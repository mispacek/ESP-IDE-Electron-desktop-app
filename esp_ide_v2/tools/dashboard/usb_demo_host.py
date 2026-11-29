"""Run the USB experiment; requires installed pyserial.

python -B esp_ide_v2/tools/dashboard/usb_demo_host.py COM15
Default: RAM only. --module uses the installed /lib module and real example.
--module --install installs one Python library, backing up a different file.
Interrupts a running program. Does not change firmware, boot.py or main.py.
"""

import argparse
import hashlib
from pathlib import Path
import sys
import time

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port")
    parser.add_argument("--module", action="store_true", help="Run the real five-variable example with /lib/espide_dashboard.py")
    parser.add_argument("--install", action="store_true", help="Install/update that single module, preserving a different existing file")
    args = parser.parse_args()
    if args.install and not args.module:
        parser.error("--install requires --module")
    if args.module:
        import debug_protocol as protocol
    else:
        import protocol
    folder = Path(__file__).resolve().parent
    sys.path.insert(0, str(folder.parents[2] / "BLE_new_driver" / "tests"))
    from hardware_support import Board

    board = Board(args.port)
    transcript = bytearray()
    snapshots = writes = 0
    decoder = protocol.Decoder(647)
    kinds = ("f",) * 5
    pending = None
    sent_float = sent_setpoint = saw_float = saw_setpoint = False
    try:
        if args.module:
            bundle = (folder / "lib" / "espide_dashboard.py").read_bytes()
            digest = hashlib.sha256(bundle).hexdigest()
            check = "import os,hashlib,binascii\npath='/lib/espide_dashboard.py'\ndef sha(path):\n with open(path,'rb') as f: return binascii.hexlify(hashlib.sha256(f.read()).digest()).decode()\ntry:\n print(sha(path))\nexcept OSError:\n print('MISSING')"
            existing = board.execute("__dash_install={}\nexec(" + repr(check) + ",__dash_install)")
            if existing != digest:
                if not args.install:
                    raise RuntimeError("Module missing/different; use --module --install")
                temporary = "/lib/.dashboard-upload-" + str(time.time_ns())
                board.put(temporary, bundle)
                actual = board.execute("print(__dash_install['sha'](" + repr(temporary) + "))")
                if actual != digest:
                    raise RuntimeError("Uploaded module SHA256 mismatch")
                backup = None
                if existing != "MISSING":
                    backup = "/lib/espide_dashboard.py.bak-" + str(time.time_ns())
                    board.execute("__dash_install['os'].rename('/lib/espide_dashboard.py'," + repr(backup) + ")")
                    print("PREVIOUS_MODULE_SAVED", backup)
                try:
                    board.execute("__dash_install['os'].rename(" + repr(temporary) + ",'/lib/espide_dashboard.py')")
                except Exception:
                    if backup is not None:
                        board.execute("__dash_install['os'].rename(" + repr(backup) + ",'/lib/espide_dashboard.py')")
                    raise
            print("MODULE_SHA256", digest, "BYTES", len(bundle))
            print(board.execute("import sys; sys.modules.pop('espide_dashboard',None)\nimport espide_dashboard\nprint('IMPORTED_MODULE',espide_dashboard.__file__)"))
            source = (folder / "examples" / "five_variables.py").read_text(encoding="utf-8")
            board.execute("__dash_app={'__name__':'dashboard_example'}\nexec(" + repr(source) + ",__dash_app)")
            run = b"__dash_app['run'](10000,True)\x04"
            end_marker = b"DASHBOARD_MODULE_END"
        else:
            for name, filename in (("codec", "protocol.py"), ("periodic", "periodic_runtime.py"), ("runtime", "runtime_prototype.py")):
                source = (folder / filename).read_text(encoding="utf-8")
                extra = ",'Runtime':__dash_periodic['Runtime']" if name == "runtime" else ""
                board.execute("import gc; gc.collect()\n__dash_" + name + "={'__name__':'dashboard_" + name + "'" + extra + "}\nexec(" + repr(source) + ", __dash_" + name + ")")
            run = b"__dash_runtime['usb_demo'](__dash_codec)\x04"
            end_marker = b"DASHBOARD_USB_DEMO_END"
        # Start without waiting for EOT: USB now carries our running protocol.
        board.serial.timeout = 0.01
        board.serial.write(run)
        board.until(b"OK")
        pending = protocol.hello(0xA1B2C305)
        board.serial.write(pending)
        sent_at = time.monotonic()
        ticket = None
        while time.monotonic() - sent_at < 13:
            chunk = board.serial.read(board.serial.in_waiting or 1)
            transcript.extend(chunk)
            for byte in chunk:
                item = decoder.push(byte)
                if item is None:
                    continue
                reply = protocol.response(protocol.frame(*item), kinds)
                if reply["kind"] == "h":
                    if reply["schema"] != 0xA1B2C305:
                        raise RuntimeError("wrong schema")
                    ticket, pending = reply["ticket"], None
                elif reply["kind"] == "!":
                    snapshots += 1
                    saw_float |= reply["values"][1] == 0.75
                    saw_setpoint |= reply["values"][4] == 0.25
                elif reply["kind"] == "-":
                    raise RuntimeError("device error: " + reply["code"])
            now = time.monotonic()
            if end_marker in transcript:
                # Consume the final report, both raw-REPL EOTs and prompt.
                while not transcript.endswith(b"\x04\x04>") and now - sent_at < 14:
                    transcript.extend(board.serial.read(board.serial.in_waiting or 1))
                    now = time.monotonic()
                break
            if ticket is not None and pending is None:
                if snapshots >= 10 and not sent_float:
                    pending = protocol.write(ticket, 1, "f", 0.75)
                    sent_float = True
                    writes += 1
                elif snapshots >= 20 and not sent_setpoint:
                    pending = protocol.write(ticket, 4, "f", 0.25)
                    sent_setpoint = True
                    writes += 1
                else:
                    continue  # No read requests: snapshots arrive autonomously.
                board.serial.write(pending)
        if not transcript.endswith(b"\x04\x04>"):
            raise RuntimeError("demo did not finish cleanly")
        tail = transcript[transcript.index(end_marker):].rstrip(b"\x04>")
        print("PORT", args.port, "PERIOD_MS", 100, "POINTS", 5, "SNAPSHOTS", snapshots, "HOST_WRITES", writes, "READ_REQUESTS", 0)
        print("FLOAT_WRITE_OBSERVED", saw_float, "SETPOINT_WRITE_OBSERVED", saw_setpoint)
        print(tail.decode("utf-8", "replace"))
        if snapshots < 50 or not saw_float or not saw_setpoint:
            raise RuntimeError("bidirectional update check failed")
    finally:
        # Ctrl+C stops the RAM experiment even on a host-side failure.
        board.serial.write(b"\x03\x03")
        board.serial.timeout = 0.1
        board.enter()
        print(board.execute("globals().pop('__dash_app',None)\nglobals().pop('__dash_install',None)\nglobals().pop('__dash_runtime',None)\nglobals().pop('__dash_periodic',None)\nglobals().pop('__dash_codec',None)\nimport gc; gc.collect()\nprint('DASHBOARD_RAM_CLEANED')"))
        board.friendly()
        board.close()
        print("FRIENDLY_REPL_RESTORED PORT_CLOSED")


if __name__ == "__main__":
    main()
