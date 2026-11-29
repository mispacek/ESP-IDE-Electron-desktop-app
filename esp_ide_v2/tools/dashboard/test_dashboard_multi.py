"""Shared REPL ownership and deferred writes to separately executed blocks."""
import unittest
from test_dashboard_module import module, p, Adapter, Clock


class MultiTests(unittest.TestCase):
    def setUp(self):
        self.io, self.clock = Adapter(), Clock()
        points = [('s0', 'i', 'inout'), ('s1', 'b', 'inout'), ('s2', 'i', 'out')]
        self.bus = module.Bus([(111, 50, points), (222, 1000, points)],
                              transport=self.io, clock=self.clock, ticket=100)
        self.values = [[10, False, 11], [20, False, 21]]
        self.reads = [0, 0]

    def tick(self, index):
        self.bus.poll()
        if self.bus.active == index:
            self.reads[index] += 1
            self.bus.channels[index].namespace.update({'s'+str(i): v for i, v in enumerate(self.values[index])})
            change = self.bus.publish(index)
        else:
            change = self.bus.take(index)
        if change:
            self.values[index][change[0]] = change[1]

    def pump(self, index, count=100):
        for _ in range(count):
            self.tick(index)
        decoder, frames = p.Decoder(), []
        for byte in self.io.tx:
            msg = decoder.push(byte)
            if msg:
                frames.append(p.response(p.frame(*msg), ('i', 'b', 'i')))
        self.io.tx.clear()
        return frames

    def test_selection_waits_for_its_block_and_writes_are_applied_there(self):
        self.io.rx.extend(p.hello(222))
        frames = self.pump(0)
        self.assertEqual([f['kind'] for f in frames], ['h'])
        self.assertEqual(self.reads, [0, 0])
        request = p.write(100, 0, 'i', 75)
        self.io.rx.extend(request)
        self.pump(0)
        self.io.rx.extend(request)  # Retry must not enqueue the same action again.
        self.pump(0)
        self.io.rx.extend(p.write(101, 1, 'b', True))
        self.pump(0)
        self.assertEqual(self.values[1], [20, False, 21])
        self.assertEqual(len(self.bus.channels[1].changes), 2)
        frames = self.pump(1)
        self.assertEqual(self.values[1], [75, True, 21])
        self.assertEqual(frames[-1]['values'], [75, True, 21])
        self.assertEqual(self.values[0], [10, False, 11])
        self.values[1][0] = 0
        self.io.rx.extend(request)
        self.pump(1)
        self.assertEqual(self.values[1][0], 0)

    def test_switch_rejects_old_writes_and_finishes_partial_frames(self):
        self.io.rx.extend(p.hello(222))
        self.pump(1)
        old_ticket = self.bus.ticket
        self.io.room = False
        self.clock.now = 1000
        self.tick(1)  # Freeze a coherent B snapshot under backpressure.
        pending = self.bus.pending
        self.io.rx.extend(p.hello(111))
        self.pump(0, 20)
        self.assertIs(self.bus.pending, pending)
        self.io.room = True
        frames = self.pump(0)
        self.assertEqual(frames[0]['kind'], '!')
        self.assertEqual(frames[1]['schema'], 111)
        self.assertNotEqual(self.bus.ticket, old_ticket)
        self.io.rx.extend(p.write(old_ticket, 0, 'i', 999))
        frames = self.pump(0)
        self.assertEqual(frames[0]['code'], 'Q')
        self.assertEqual(self.values[0][0], 10)
        reads = self.reads[1]
        self.pump(1)
        self.assertEqual(self.reads[1], reads)
        self.io.rx.extend(p.hello(999))
        frames = self.pump(0)
        self.assertEqual(frames[0]['code'], 'C')
        self.assertEqual(self.bus.active, 0)

    def test_accepted_write_survives_switch_without_reading_inactive_inputs(self):
        self.io.rx.extend(p.hello(222))
        self.pump(0)
        self.io.rx.extend(p.write(100, 0, 'i', 30))
        self.pump(0)
        self.io.rx.extend(p.hello(111))
        self.pump(0)
        self.pump(1)
        self.assertEqual(self.values[1][0], 30)
        self.assertEqual(self.reads[1], 0)
        with self.assertRaises(ValueError):
            module.Bus([(111, 50, [('x', 'i', 'out')])] * 2, transport=self.io, clock=self.clock)


if __name__ == '__main__':
    unittest.main()
