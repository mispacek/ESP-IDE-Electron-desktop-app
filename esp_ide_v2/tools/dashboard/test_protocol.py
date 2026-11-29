"""Wire compatibility and transaction guarantees; no connected board required."""

import base64
import math
from pathlib import Path
import unittest

import protocol as p


def examples():
    ticket, schema = 0x12345678, 0xA1B2C3D4
    return {
        "hello": p.hello(schema),
        "info": p.info(schema, ticket),
        "read": p.read(ticket),
        "write_int": p.write(ticket, 0, "i", 42),
        "write_float": p.write(ticket, 1, "f", 0.125),
        "write_bool": p.write(ticket, 2, "b", True),
        "write_text": p.write(ticket, 3, "s", "Žluťoučký"),
        "write_empty": p.write(ticket, 3, "s", ""),
        "snapshot": p.snapshot(ticket, ("i", "f", "b", "s"), (42, 0.125, True, "Žluťoučký")),
        "error": p.error(ticket, "T"),
    }


def device(kinds=("i",), writable=(True,), values=(0,), ticket=0x12345678):
    result = p.ReferenceDevice(0xA1B2C3D4, ticket, kinds, writable, values)
    result.accept(p.hello(result.schema))
    return result


def decoded(stream, decoder=None):
    decoder = decoder or p.Decoder()
    found = []
    for byte in stream:
        result = decoder.push(byte)
        if result is not None:
            found.append(result)
    return found


class ProtocolTests(unittest.TestCase):
    def test_crc_check_and_independent_polynomial_division(self):
        self.assertEqual(p.crc8(b"123456789"), 0xF4)
        for data in (b"", bytes(range(256)), b"?12345678", b"=1234567800:1"):
            remainder = int.from_bytes(data, "big") << 8
            for bit in range(remainder.bit_length() - 1, 7, -1):
                if remainder & (1 << bit):
                    remainder ^= 0x107 << (bit - 8)
            self.assertEqual(p.crc8(data), remainder)

    def test_shared_golden_frames(self):
        vectors = dict(line.split("\t") for line in Path(__file__).with_name("vectors.tsv").read_text(encoding="ascii").splitlines())
        self.assertEqual(set(vectors), set(examples()))
        for name, encoded in examples().items():
            self.assertEqual(encoded, vectors[name].replace("\\n", "\n").encode("ascii"), name)
            self.assertEqual(p.frame(*p.unframe(encoded)), encoded)

    def test_value_round_trips_and_unicode_boundaries(self):
        values = {
            "i": (-2147483648, -1, 0, 2147483647),
            "f": (-0.0, 0.125, math.pi, 1.7976931348623157e308, -5e-324, 1.2345678901234567e-6),
            "b": (False, True),
            "s": ("", "Žluťoučký", "\ufeffBOM", "a,~*\r\n\x00", "😀" * 64),
        }
        for kind, items in values.items():
            for value in items:
                with self.subTest(kind=kind, value=value):
                    token = p.encode_value(kind, value)
                    self.assertEqual(p.decode_value(kind, token), value)
                    self.assertNotIn(b"~", token)
        self.assertLess(math.copysign(1, p.decode_value("f", p.encode_value("f", -0.0))), 0)
        self.assertEqual(p.decode_value("f", b"AAAAPg"), 0.125)  # native float32
        for token in (b"AACAfw", b"AAAAPh"):
            with self.assertRaises(ValueError):
                p.decode_value("f", token)
        self.assertEqual(len(p.encode_value("s", "😀" * 64)), 344)

    def test_strict_numeric_syntax_and_types(self):
        for token in (b"", b"+1", b"01", b".5", b"1.", b"NaN", b"inf", b"1e", b"1e+", b"1e1234", b"1_0", b"0x10", b"1 ", b"--1"):
            with self.subTest(token=token):
                with self.assertRaises(ValueError):
                    p.decode_value("f", token)
        for kind, value in (("i", True), ("i", 2147483648), ("i", 1.5), ("f", True), ("f", float("inf")), ("f", float("nan")), ("b", 1), ("s", "a" * 65)):
            with self.subTest(kind=kind, value=value):
                with self.assertRaises(ValueError):
                    p.encode_value(kind, value)

    def test_invalid_utf8_and_noncanonical_base64(self):
        for data in (b"\xc0\xaf", b"\xed\xa0\x80", b"\xf4\x90\x80\x80", b"\xf0\x9f", b"\x80", b"\xe2\x28\xa1"):
            with self.subTest(data=data):
                with self.assertRaises(ValueError):
                    p.decode_value("s", base64.b64encode(data))
        for token in (b"Zg=", b"Zh==", b"Z g==", b"!!!!", b"Zg==\n"):
            with self.subTest(token=token):
                with self.assertRaises(ValueError):
                    p.decode_value("s", token)

    def test_every_fragment_boundary_and_stream_noise(self):
        data = examples()["snapshot"]
        expected = [p.unframe(data)]
        for split in range(len(data) + 1):
            decoder = p.Decoder()
            self.assertEqual(decoded(data[:split], decoder) + decoded(data[split:], decoder), expected)
        stream = b"ordinary print without LF" + data + b"\nnoise\n~?partial" + data + data.replace(b"\n", b"\r\n")
        self.assertEqual(decoded(stream), expected * 3)

    def test_crc_rejects_each_single_bit_mutation(self):
        data = p.write(0x12345678, 0, "i", 12345)
        for pos in range(1, len(data) - 4):
            for bit in range(8):
                changed = bytearray(data)
                changed[pos] ^= 1 << bit
                with self.assertRaises(ValueError):
                    p.unframe(changed)

    def test_capacity_maximum_frame_and_resynchronization(self):
        data = p.snapshot(1, ("s",) * 32, ("😀" * 64,) * 32)
        self.assertEqual(len(data), p.MAX_FRAME)
        self.assertEqual(decoded(data), [p.unframe(data)])
        self.assertEqual(decoded(data.replace(b"\n", b"\r\n")), [p.unframe(data)])
        small = p.read(1)
        self.assertEqual(decoded(small, p.Decoder(len(small) - 1)), [])
        decoder = p.Decoder(len(small))
        self.assertEqual(decoded(b"~?" + b"A" * 100 + b"\n" + small, decoder), [p.unframe(small)])
        for malformed in (b"~?x\rjunk*00\n", b"~?x\r\r\n", b"~?x*00\n", b"~?x*aa\n"):
            self.assertEqual(decoded(malformed + small), [p.unframe(small)])

    def test_handshake_schema_version_and_restart(self):
        server = p.ReferenceDevice(4, 100, ("i",), (True,), (0,))
        self.assertEqual(p.response(server.accept(p.write(100, 0, "i", 1)), ("i",))["code"], "C")
        self.assertEqual(server.ticket, 100)
        self.assertEqual(p.response(server.accept(p.hello(5)), ())["code"], "C")
        self.assertEqual(p.response(server.accept(p.frame(b"H", b"0100000004")), ())["code"], "V")
        self.assertEqual(p.response(server.accept(p.hello(4)), ())["ticket"], 100)
        server.accept(p.write(100, 0, "i", 1))
        fresh = p.ReferenceDevice(4, 200, ("i",), (True,), (0,))
        fresh.accept(p.hello(4))
        self.assertEqual(p.response(fresh.accept(p.write(100, 0, "i", 1)), ())["code"], "Q")
        self.assertEqual(fresh.values, [0])

    def test_lost_ack_does_not_set_completed_flag_again(self):
        server = device(kinds=("b",), values=(False,))
        request = p.write(server.ticket, 0, "b", True)
        first_reply = server.accept(request)
        self.assertEqual(server.values, [True])
        server.values[0] = False  # User program completed the action.
        self.assertEqual(server.accept(request), first_reply)
        self.assertEqual(server.accept(request.replace(b"\n", b"\r\n")), first_reply)
        self.assertEqual(server.values, [False])
        next_reply = p.response(server.accept(p.read(server.ticket)), ("b",))
        self.assertEqual(next_reply["values"], [False])

    def test_crc_collision_is_not_a_duplicate_request(self):
        seen = {}
        for value in range(300):
            request = p.write(0x12345678, 0, "i", value)
            checksum = bytes(request[-3:-1])
            if checksum in seen:
                first = seen[checksum]
                second = request
                break
            seen[checksum] = request
        server = device()
        server.accept(first)
        server.values[0] = 0
        self.assertEqual(p.response(server.accept(second), ())["code"], "D")
        self.assertEqual(server.values, [0])

    def test_errors_consume_one_ticket_and_replay_without_mutation(self):
        requests = (
            (lambda ticket: p.write(ticket, 2, "i", 1), "I"),
            (lambda ticket: p.write(ticket, 1, "i", 1), "R"),
            (lambda ticket: p.frame(b"=", ("%08X00:nope" % ticket).encode()), "T"),
            (lambda ticket: p.frame(b"?", ("%08Xx" % ticket).encode()), "P"),
        )
        server = device(kinds=("i", "i"), writable=(True, False), values=(0, 0))
        for build, code in requests:
            ticket = server.ticket
            request = build(ticket)
            reply = server.accept(request)
            self.assertEqual(p.response(reply, ())["code"], code)
            self.assertEqual(server.ticket, ticket + 1)
            self.assertEqual(server.accept(request), reply)
            self.assertEqual(server.values, [0, 0])

    def test_bad_crc_does_not_consume_ticket_and_counter_wraps(self):
        server = device(ticket=0xFFFFFFFF)
        with self.assertRaises(ValueError):
            server.accept(b"~?FFFFFFFF*00\n")
        self.assertEqual(server.ticket, 0xFFFFFFFF)
        server.accept(p.read(server.ticket))
        self.assertEqual(server.ticket, 0)
        self.assertEqual(p.response(server.accept(p.read(0)), ("i",))["ticket"], 0)

    def test_snapshot_is_prepared_before_a_write_is_committed(self):
        server = device(kinds=("i", "f"), writable=(True, False), values=(0, 1.0))
        server.values[1] = float("nan")
        reply = server.accept(p.write(server.ticket, 0, "i", 42))
        self.assertEqual(p.response(reply, ())["code"], "T")
        self.assertEqual(server.values[0], 0)

    def test_malformed_response_and_invalid_helpers(self):
        for data in (p.frame(b"!", b"00000001:1,2"), p.frame(b"!", b"nothex__:1"), p.frame(b"h", b"0100000001")):
            with self.assertRaises(ValueError):
                p.response(data, ("i",))
        for call in (lambda: p.read(True), lambda: p.read(1 << 32), lambda: p.error(1, ""), lambda: p.frame(b"?", b"~"), lambda: p.snapshot(1, (), ())):
            with self.assertRaises(ValueError):
                call()


if __name__ == "__main__":
    unittest.main()
