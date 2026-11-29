"""Short physical check of the actual Blockly-generated program; no boot/main edits."""
from pathlib import Path
import sys, time, json, hashlib

ROOT = Path(__file__).resolve().parents[4]
sys.path[:0] = [str(ROOT / 'BLE_new_driver/tests'), str(Path(__file__).resolve().parents[1])]
from hardware_support import Board
import debug_protocol as p

folder = Path(__file__).parent
plan = json.loads((folder / 'generated_dashboard.json').read_text())
source = (folder / 'generated_dashboard.py').read_text()
module = (folder.parent / 'lib/espide_dashboard.py').read_bytes()
board = Board('COM15')
running = False
try:
    board.enter()
    backup = '/lib/espide_dashboard.py.bak-' + str(time.time_ns())
    board.put('/lib/espide_dashboard.py.new', module)
    assert board.digest('/lib/espide_dashboard.py.new') == hashlib.sha256(module).hexdigest()
    board.execute("import os,sys\nos.rename('/lib/espide_dashboard.py',%r)\nos.rename('/lib/espide_dashboard.py.new','/lib/espide_dashboard.py')\nsys.modules.pop('espide_dashboard',None)" % backup)
    board.execute('__dash_scope={"__name__":"dashboard_test"}\n__dash_source=' + repr(source))
    board.serial.write(b'exec(__dash_source,__dash_scope)\x04')
    board.until(b'OK'); running = True
    decoder, samples, ticket = p.Decoder(), [], None
    targets = [(1,'f',0.75),(2,'b',False),(3,'s','Hello <end>')]
    sent, paused, resumed, pause_counter = 0, False, False, None
    start = time.monotonic()
    board.serial.write(p.hello(plan['schema']))
    while time.monotonic() - start < 4.0:
        for byte in board.serial.read(board.serial.in_waiting or 1):
            message = decoder.push(byte)
            if message is None: continue
            reply = p.response(p.frame(*message), ('i','f','b','s'))
            if reply['kind'] == 'h': ticket = reply['ticket']
            elif reply['kind'] == '!': samples.append(reply['values'])
            else: raise AssertionError(reply)
        if ticket is not None and sent < len(targets) and len(samples) >= (sent+1)*6:
            index,kind,value = targets[sent]
            frame = p.write(ticket,index,kind,value)
            for offset in range(0,len(frame),2):
                board.serial.write(frame[offset:offset+2]); time.sleep(0.005)
            ticket = None; sent += 1
        if sent == 3 and ticket is not None and len(samples) >= 30 and not paused:
            board.serial.write(p.frame(b'H', b'')); paused = True
            pause_counter = samples[-1][0]; pause_time = time.monotonic()
        if paused and not resumed and time.monotonic()-pause_time > 0.25:
            board.serial.write(p.hello(plan['schema'])); resumed = True
    assert len(samples) >= 40, len(samples)
    assert samples[-1][1:] == [0.75,False,'Hello <end>'], samples[-1]
    assert resumed and samples[-1][0] > pause_counter
    board.serial.write(b'\x03')
    board.until(b'\x04'); board.until(b'\x04'); board.until(b'>'); running = False
    actual = board.execute("print(__dash_scope['class2'],__dash_scope['enabled'],__dash_scope['message'])")
    report = dict(board='ESP32-C3',port='COM15',transport='USB',period_ms=50,
        samples=len(samples),seconds=round(time.monotonic()-start,2),last= samples[-1],
        pause_resume=True,namespace=actual,library_bytes=len(module),library_sha256=hashlib.sha256(module).hexdigest(),backup=backup)
    (folder/'2026-10-23-generated-device.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False))
    board.execute("del __dash_source,__dash_scope\nimport gc\ngc.collect()")
    board.friendly()
finally:
    if running:
        board.serial.write(b'\x03\x03'); time.sleep(0.1)
    board.close()
