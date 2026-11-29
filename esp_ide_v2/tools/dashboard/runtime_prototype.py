"""M3 cooperative runtime. Transport backpressure is an adapter contract.

Pass the protocol module (or its namespace) as codec. No files, pins or radio
are changed. PolledStdio is experimental: POLLOUT alone is not proof that a
firmware's stdout cannot block. Qualify each firmware/transport separately.
"""


try:
    Runtime  # Supplied by the RAM loader; ordinary imports use the module below.
except NameError:
    from periodic_runtime import Runtime


class PolledStdio:
    """USB/BLE/WebREPL stdio experiment, not yet a qualified adapter.

    RX reads only one byte after POLLIN, avoiding read(n) waiting for n bytes.
    TX is bounded by Runtime, but some firmware reports POLLOUT permanently.
    """

    def __init__(self):
        import sys
        import select
        self.select = select
        self.input = sys.stdin.buffer
        self.output = sys.stdout.buffer
        self.byte = bytearray(1)
        self.rx = select.poll()
        self.tx = select.poll()
        self.rx.register(self.input, select.POLLIN)
        self.tx.register(self.output, select.POLLOUT)
        self.rx_events = self.rx.ipoll if hasattr(self.rx, "ipoll") else self.rx.poll
        self.tx_events = self.tx.ipoll if hasattr(self.tx, "ipoll") else self.tx.poll

    def read_byte(self):
        for event in self.rx_events(0):
            if event[1] & self.select.POLLIN and self.input.readinto(self.byte):
                return self.byte[0]
        return None

    def try_write(self, data):
        for event in self.tx_events(0):
            if event[1] & self.select.POLLOUT:
                return self.output.write(data)
        return 0


def usb_demo(codec, duration_ms=10000, period_ms=100):
    """Five numeric points, periodic push and a 5ms application loop; no pins."""
    import os
    import time
    import gc
    kinds = ("f",) * 5
    values = [0.125] * 5
    seed = int.from_bytes(os.urandom(4), "little")
    runtime = Runtime(codec, PolledStdio(), 0xA1B2C305, seed, kinds,
                      (False, True, True, True, True), values, period_ms=period_ms, timing=True)
    gc.collect()
    ram_before = gc.mem_free()
    start = time.ticks_ms()
    deadline = time.ticks_us()
    loops = writes = missed = max_service = max_busy = 0
    total_service = 0
    while time.ticks_diff(time.ticks_ms(), start) < duration_ms:
        begun = time.ticks_us()
        # Synthetic application: moving graph data and program-owned action reset.
        values[0] = (loops % 200) / 200
        service_start = time.ticks_us()
        change = runtime.tick(values)
        service_us = time.ticks_diff(time.ticks_us(), service_start)
        total_service += service_us
        max_service = max(max_service, service_us)
        if change is not None:
            values[change[0]] = change[1]
            writes += 1
        busy = time.ticks_diff(time.ticks_us(), begun)
        max_busy = max(max_busy, busy)
        loops += 1
        deadline = time.ticks_add(deadline, 5000)
        remaining = time.ticks_diff(deadline, time.ticks_us())
        if remaining > 0:
            time.sleep_us(remaining)
        else:
            missed += 1
            deadline = time.ticks_us()
    gc.collect()
    print("\nDASHBOARD_USB_DEMO_END")
    print("loops", loops, "writes", writes, "missed", missed)
    print("service_avg_us", total_service / loops, "service_max_us", max_service,
          "busy_max_us", max_busy)
    print("ram_before", ram_before, "ram_after_gc", gc.mem_free())
    print("rx_max_us", runtime.rx_max_us, "prepare_max_us", runtime.prepare_max_us,
          "tx_max_us", runtime.tx_max_us)
    print("frames", runtime.frames, "errors", runtime.errors, "period_ms", period_ms)
