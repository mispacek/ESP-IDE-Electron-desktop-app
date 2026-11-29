"""Focused checks for push scheduling, immutable pending TX and write replay."""
import unittest
import protocol as p
from periodic_runtime import Runtime


class Clock:
    now = 0
    def ticks_ms(self): return self.now
    def ticks_add(self, value, offset): return value + offset
    def ticks_diff(self, a, b): return a - b


class Adapter:
    def __init__(self): self.rx, self.tx, self.room = bytearray(), bytearray(), True
    def read_byte(self): return self.rx.pop(0) if self.rx else None
    def try_write(self, data):
        if not self.room: return 0
        self.tx.extend(data)
        return len(data)


class PeriodicTests(unittest.TestCase):
    def setup_runtime(self):
        adapter, clock, values = Adapter(), Clock(), [0.125] * 5
        runtime = Runtime(p, adapter, 123, 456, ('f',) * 5, (True,) * 5, values, clock=clock)
        adapter.rx.extend(p.hello(123))
        self.pump(runtime, adapter, values)
        return runtime, adapter, clock, values

    def pump(self, runtime, adapter, values, count=40):
        for _ in range(count): runtime.tick(values)
        decoder, frames = p.Decoder(), []
        for byte in adapter.tx:
            message = decoder.push(byte)
            if message is not None: frames.append(p.response(p.frame(*message), ('f',) * 5))
        adapter.tx.clear()
        return frames

    def test_periodic_snapshots_without_read_requests(self):
        runtime, adapter, clock, values = self.setup_runtime()
        self.assertEqual(runtime.frames, 1)
        self.assertEqual(runtime.ticket, 456)
        self.assertEqual(self.pump(runtime, adapter, values), [])
        clock.now = 100
        values[0] = 0.75
        frames = self.pump(runtime, adapter, values)
        self.assertEqual(len(frames), 1)
        self.assertEqual(frames[0]['values'], values)
        self.assertEqual(runtime.frames, 2)

    def test_write_retry_cannot_repeat_program_action(self):
        runtime, adapter, clock, values = self.setup_runtime()
        request = p.write(456, 1, 'f', 0.75)
        adapter.rx.extend(request)
        frames = self.pump(runtime, adapter, values)
        self.assertEqual(values[1], 0.75)
        self.assertEqual(frames[0]['kind'], 'h')
        self.assertEqual(frames[0]['ticket'], 457)
        values[1] = 0.0  # Application consumed/reset the value.
        adapter.rx.extend(request)
        frames = self.pump(runtime, adapter, values)
        self.assertEqual(frames[0]['ticket'], 457)
        self.assertEqual(values[1], 0.0)
        adapter.rx.extend(p.write(456, 1, 'f', 0.5))
        self.assertEqual(self.pump(runtime, adapter, values)[0]['code'], 'D')

    def test_full_tx_keeps_one_unchanged_snapshot_then_resumes(self):
        runtime, adapter, clock, values = self.setup_runtime()
        clock.now = 100
        adapter.room = False
        runtime.tick(values)
        frozen = bytes(runtime.pending)
        values[0] = 0.75
        clock.now = 1000
        for _ in range(10): runtime.tick(values)
        self.assertEqual(bytes(runtime.pending), frozen)
        self.assertEqual(runtime.frames, 2)
        adapter.room = True
        frames = self.pump(runtime, adapter, values)
        self.assertEqual(frames[0]['values'][0], 0.125)
        self.assertEqual(frames[1]['values'][0], 0.75)
        self.assertEqual(runtime.frames, 3)
        clock.now = 1100
        values[0] = float('nan')
        self.pump(runtime, adapter, values)
        self.assertEqual(runtime.errors, 1)


if __name__ == '__main__': unittest.main()
