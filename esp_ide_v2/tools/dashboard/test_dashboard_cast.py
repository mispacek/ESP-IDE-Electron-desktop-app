"""Read-side casts must not mutate the program or stop its loop."""
import unittest
from test_dashboard_module import module, p, Adapter, Clock


class CastTests(unittest.TestCase):
    def test_primitive_conversions(self):
        for kind, value, expected in [
            ('s', True, b'True'), ('s', 42, b'42'), ('s', 1.25, b'1.25'),
            ('i', True, 1), ('i', 4.8, 4), ('i', '12', 12),
            ('f', False, 0.0), ('f', '2.5', 2.5),
            ('b', 'False', False), ('b', 'ano', True), ('b', '0.0', False),
            ('b', 3, True), ('b', 0, False),
        ]:
            with self.subTest(kind=kind, value=value):
                self.assertEqual(module.checked(kind, value), expected)
        for kind, value in [('f', 'nan'), ('i', 2**31), ('b', 'unknown'), ('s', 'a'*65)]:
            with self.subTest(kind=kind, value=value), self.assertRaises(ValueError):
                module.checked(kind, value)

    def test_bad_initial_value_and_later_recovery_keep_program_running(self):
        namespace = {'count':'invalid', 'gain':'2.5', 'state':'false', 'text':42}
        points = [(name, kind, 'inout') for name, kind in zip(namespace, ('i','f','b','s'))]
        adapter, clock = Adapter(), Clock()
        dashboard = module.Dashboard(namespace, points, 123, transport=adapter, clock=clock, ticket=1)
        adapter.rx.extend(p.hello(123))
        def pump():
            for _ in range(150):
                dashboard.update()
            decoder, frames = p.Decoder(), []
            for byte in adapter.tx:
                message = decoder.push(byte)
                if message:
                    frames.append(p.response(p.frame(*message), ('i','f','b','s')))
            adapter.tx.clear()
            return frames
        self.assertEqual([f['kind'] for f in pump()], ['h'])
        self.assertGreater(dashboard.errors, 0)
        namespace['count'], clock.now = True, 100
        self.assertEqual(pump()[-1]['values'], [1, 2.5, False, '42'])
        self.assertIs(namespace['count'], True)
        self.assertEqual(namespace['gain'], '2.5')
        self.assertEqual(namespace['state'], 'false')
        self.assertEqual(namespace['text'], 42)
        namespace['count'], clock.now = None, 200
        self.assertEqual(pump(), [])
        namespace['count'], clock.now = 4.8, 300
        self.assertEqual(pump()[-1]['values'][0], 4)

    def test_text_validation_boundaries_and_cache(self):
        for text in ('', 'a'*64, '\u0100'*64, '\U0001f600'*64, chr(0x10ffff)):
            expected = text.encode('utf-8')
            self.assertEqual(module.text_bytes(text), expected)
            self.assertIs(module.text_bytes(text), module.text_bytes(text))
        for data in (b'\xc0\x80', b'\xc1\xbf', b'\xe0\x80\x80',
                     b'\xed\xa0\x80', b'\xf0\x80\x80\x80',
                     b'\xf4\x90\x80\x80', b'\xf5\x80\x80\x80', b'\xc2A'):
            with self.subTest(data=data), self.assertRaises(ValueError):
                module.decode_value('s', module.base64(data))
        for text in ('a'*65, '\U0001f600'*65):
            with self.assertRaises(ValueError):
                module.text_bytes(text)


if __name__ == '__main__':
    unittest.main()
