"""Public single-file API: named globals, permissions and all four point types."""
import importlib.util
from pathlib import Path
import unittest
import debug_protocol as p
from test_periodic_runtime import Adapter, Clock

spec = importlib.util.spec_from_file_location('espide_dashboard', Path(__file__).with_name('lib') / 'espide_dashboard.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ModuleTests(unittest.TestCase):
    def drain(self, dashboard, adapter, kinds):
        for _ in range(200): dashboard.update()
        decoder, replies = p.Decoder(), []
        for byte in adapter.tx:
            message = decoder.push(byte)
            if message is not None: replies.append(p.response(p.frame(*message), kinds))
        adapter.tx.clear()
        return replies

    def test_real_globals_capture_write_and_replay(self):
        namespace = dict(pv=0.0, kp=1.0, ki=0.1, kd=0.0, target=0.5)
        kinds = ('f',) * 5
        points = [(name, 'f', 'out' if name == 'pv' else 'inout') for name in namespace]
        adapter, clock = Adapter(), Clock()
        dashboard = module.Dashboard(namespace, points, 123, transport=adapter, clock=clock, ticket=456)
        adapter.rx.extend(p.hello(123))
        self.drain(dashboard, adapter, kinds)
        namespace['pv'] = 0.75
        clock.now = 100
        self.assertEqual(self.drain(dashboard, adapter, kinds)[0]['values'][0], 0.75)
        request = p.write(456, 1, 'f', 0.5)
        adapter.rx.extend(request)
        self.drain(dashboard, adapter, kinds)
        self.assertEqual(namespace['kp'], 0.5)
        namespace['kp'] = 0.0
        adapter.rx.extend(request)
        self.drain(dashboard, adapter, kinds)
        self.assertEqual(namespace['kp'], 0.0)
        adapter.rx.extend(p.write(457, 0, 'f', 0.5))
        self.assertEqual(self.drain(dashboard, adapter, kinds)[0]['code'], 'R')
        self.assertEqual(namespace['pv'], 0.75)
        dashboard.close()
        self.assertIsNone(dashboard.update())

    def test_mixed_types_and_binding_validation(self):
        namespace = dict(count=42, gain=0.125, action=True, text='Čapek')
        kinds = ('i', 'f', 'b', 's')
        adapter, clock = Adapter(), Clock()
        points = [(name, kind, 'inout') for name, kind in zip(namespace, kinds)]
        dashboard = module.Dashboard(namespace, points, 123, transport=adapter, clock=clock, ticket=1)
        adapter.rx.extend(p.hello(123))
        replies = self.drain(dashboard, adapter, kinds)
        self.assertEqual(replies[-1]['values'], list(namespace.values()))
        for ticket, index, kind, value in ((1, 0, 'i', -2147483648), (2, 2, 'b', False), (3, 3, 's', '😀' * 64)):
            adapter.rx.extend(p.write(ticket, index, kind, value))
            self.drain(dashboard, adapter, kinds)
            self.assertEqual(namespace[list(namespace)[index]], value)
        with self.assertRaises(ValueError): p.write(4, 3, 's', 'a' * 65)
        # A signed index must not bypass the read-only check via Python indexing.
        adapter.rx.extend(p.frame(b'=', b'00000004-1:1'))
        self.drain(dashboard, adapter, kinds)
        self.assertEqual(namespace['text'], '😀' * 64)
        with self.assertRaises(ValueError):
            module.Dashboard(namespace, [('missing', 'f', 'inout')], 1, transport=adapter, clock=clock)

    def test_backpressure_freezes_snapshot_without_growing_queue(self):
        namespace, adapter, clock = dict(value=1.0), Adapter(), Clock()
        dashboard = module.Dashboard(namespace, [('value', 'f', 'inout')], 123,
                                     transport=adapter, clock=clock, ticket=1)
        adapter.rx.extend(b'x' * 30 + p.hello(123))
        self.drain(dashboard, adapter, ('f',))
        adapter.room, clock.now = False, 100
        dashboard.update()
        pending = dashboard.pending
        namespace['value'], clock.now = 2.0, 1000
        for _ in range(20): dashboard.update()
        self.assertIs(dashboard.pending, pending)
        self.assertEqual(p.response(bytes(pending), ('f',))['values'], [1.0])
        adapter.room = True
        values = [reply['values'] for reply in self.drain(dashboard, adapter, ('f',))]
        self.assertEqual(values, [[1.0], [2.0]])

    def test_50ms_period_and_pause_keep_program_variables(self):
        namespace, adapter, clock = dict(counter=1), Adapter(), Clock()
        dashboard = module.Dashboard(namespace, [('counter','i','inout')], 123,
                                     period_ms=50, transport=adapter, clock=clock, ticket=1)
        adapter.rx.extend(p.hello(123))
        self.drain(dashboard, adapter, ('i',))
        clock.now=49
        self.assertEqual(self.drain(dashboard, adapter, ('i',)), [])
        clock.now=50
        self.assertEqual(self.drain(dashboard, adapter, ('i',))[0]['values'], [1])
        adapter.rx.extend(p.frame(b'H'))
        self.assertEqual(self.drain(dashboard, adapter, ('i',))[0]['kind'], 'h')
        clock.now=100
        namespace['counter']=2
        self.assertEqual(self.drain(dashboard, adapter, ('i',)), [])
        self.assertEqual(namespace['counter'], 2)

    def test_available_write_applies_without_waiting_for_period(self):
        namespace, adapter, clock = dict(value=0.0), Adapter(), Clock()
        dashboard = module.Dashboard(namespace, [('value','f','inout')], 123,
                                     period_ms=1000, transport=adapter, clock=clock, ticket=1)
        adapter.rx.extend(p.hello(123))
        dashboard.update()
        first, second = p.write(1, 0, 'f', 2.5), p.write(2, 0, 'f', 3.5)
        adapter.rx.extend(first + second)
        self.assertEqual(dashboard.update(), (0, 2.5))
        self.assertEqual(namespace['value'], 2.5)
        self.assertEqual(bytes(adapter.rx), second)
        self.assertEqual(dashboard.update(), (0, 3.5))
        self.assertEqual(clock.now, 0)
        request = p.write(3, 0, 'f', 4.5)
        adapter.rx.extend(request[:9])
        self.assertIsNone(dashboard.update())
        self.assertFalse(adapter.rx)
        adapter.rx.extend(request[9:])
        self.assertEqual(dashboard.update(), (0, 4.5))

    def test_rx_budget_and_long_utf8_command(self):
        namespace, adapter, clock = dict(text=''), Adapter(), Clock()
        dashboard = module.Dashboard(namespace, [('text','s','inout')], 123,
                                     transport=adapter, clock=clock, ticket=1)
        adapter.rx.extend(b'x' * 512)
        dashboard.update()
        self.assertEqual(len(adapter.rx), 384)
        adapter.rx.clear()
        adapter.rx.extend(p.hello(123))
        dashboard.update()
        text = '\U0001f600' * 64
        adapter.rx.extend(p.write(1, 0, 's', text))
        self.assertIsNone(dashboard.update())
        self.assertIsNone(dashboard.update())
        self.assertEqual(dashboard.update(), (0, text))

    def test_rx_yields_when_clock_budget_expires(self):
        class AdvancingClock(Clock):
            def ticks_ms(self):
                self.now += 1
                return self.now
        adapter = Adapter()
        dashboard = module.Dashboard({'value':0}, [('value','i','inout')], 123,
                                     transport=adapter, clock=AdvancingClock(), ticket=1)
        adapter.rx.extend(b'x' * 128)
        dashboard.update()
        self.assertEqual(len(adapter.rx), 120)


if __name__ == '__main__': unittest.main()
