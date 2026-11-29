"""Real device-library file reads under fragmented and backpressured transport."""
import base64
import os
from pathlib import Path
import tempfile
import unittest
from test_dashboard_module import module, Adapter, Clock

class FilesTests(unittest.TestCase):
    def test_files_do_not_change_session_and_writes_still_work(self):
        with tempfile.TemporaryDirectory() as folder:
            old = os.getcwd()
            try:
                os.chdir(folder)
                data = ('Český text <end> ' * 20).encode()
                Path('dashboard.json').write_bytes(data)
                io, clock = Adapter(), Clock()
                d = module.Dashboard({'value': 0}, [('value', 'i', 'inout')], 123,
                                     transport=io, clock=clock, ticket=10)

                def request(kind, body):
                    io.rx.extend(module.frame(kind, body))
                    for _ in range(50):
                        d.update()
                    result = bytes(io.tx)
                    io.tx.clear()
                    return result

                self.assertIn(b'<debh>', request(b'H', d.prefix))
                ticket = d.ticket
                received = bytearray()
                while True:
                    key = ('B%08X' % len(received)).encode()
                    reply = request(b'C', key)
                    prefix = b'<debc>' + key + b':D'
                    self.assertTrue(reply.startswith(prefix), reply)
                    chunk = base64.b64decode(reply[len(prefix):-5])
                    self.assertLessEqual(len(chunk), 64)
                    received.extend(chunk)
                    if len(chunk) < 64:
                        break
                self.assertEqual(received, data)
                self.assertEqual(d.ticket, ticket)
                self.assertTrue(d.enabled)
                self.assertIn(b':E<end>', request(b'C', b'F000000FF00000000'))
                self.assertIn(b':E<end>', request(b'C', b'F../../..00000000'))
                Path('dashboard.json').unlink()
                self.assertIn(b':E<end>', request(b'C', b'B00000000'))
                request(b'=', b'0000000A00:42')
                self.assertEqual(d.namespace['value'], 42)
                self.assertEqual(d.ticket, 11)
            finally:
                os.chdir(old)


if __name__ == '__main__':
    unittest.main()
