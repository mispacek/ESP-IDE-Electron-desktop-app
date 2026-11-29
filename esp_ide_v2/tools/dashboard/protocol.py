"""Dashboard v2 codec and transaction model, without transport I/O.

This is a milestone-2 reference, not the production loop or a firmware driver.
"""

import binascii
from math import isfinite
from struct import pack, unpack

VERSION = 2
MAX_POINTS = 32
MAX_TEXT_CHARS = 64
MAX_TEXT_BYTES = 256
MAX_FRAME = 14 + 345 * MAX_POINTS
_KINDS = b"Hh?=!-"
_HEX = b"0123456789ABCDEF"
# A single table lookup per byte; no firmware-specific native emitter required.
_CRC = b"\x00\x07\x0e\x09\x1c\x1b\x12\x15\x38\x3f\x36\x31\x24\x23\x2a\x2d\x70\x77\x7e\x79\x6c\x6b\x62\x65\x48\x4f\x46\x41\x54\x53\x5a\x5d\xe0\xe7\xee\xe9\xfc\xfb\xf2\xf5\xd8\xdf\xd6\xd1\xc4\xc3\xca\xcd\x90\x97\x9e\x99\x8c\x8b\x82\x85\xa8\xaf\xa6\xa1\xb4\xb3\xba\xbd\xc7\xc0\xc9\xce\xdb\xdc\xd5\xd2\xff\xf8\xf1\xf6\xe3\xe4\xed\xea\xb7\xb0\xb9\xbe\xab\xac\xa5\xa2\x8f\x88\x81\x86\x93\x94\x9d\x9a\x27\x20\x29\x2e\x3b\x3c\x35\x32\x1f\x18\x11\x16\x03\x04\x0d\x0a\x57\x50\x59\x5e\x4b\x4c\x45\x42\x6f\x68\x61\x66\x73\x74\x7d\x7a\x89\x8e\x87\x80\x95\x92\x9b\x9c\xb1\xb6\xbf\xb8\xad\xaa\xa3\xa4\xf9\xfe\xf7\xf0\xe5\xe2\xeb\xec\xc1\xc6\xcf\xc8\xdd\xda\xd3\xd4\x69\x6e\x67\x60\x75\x72\x7b\x7c\x51\x56\x5f\x58\x4d\x4a\x43\x44\x19\x1e\x17\x10\x05\x02\x0b\x0c\x21\x26\x2f\x28\x3d\x3a\x33\x34\x4e\x49\x40\x47\x52\x55\x5c\x5b\x76\x71\x78\x7f\x6a\x6d\x64\x63\x3e\x39\x30\x37\x22\x25\x2c\x2b\x06\x01\x08\x0f\x1a\x1d\x14\x13\xae\xa9\xa0\xa7\xb2\xb5\xbc\xbb\x96\x91\x98\x9f\x8a\x8d\x84\x83\xde\xd9\xd0\xd7\xc2\xc5\xcc\xcb\xe6\xe1\xe8\xef\xfa\xfd\xf4\xf3"
# Preserve native precision; float32 targets need only six Base64 characters.
_FLOAT_FORMAT = "<f" if float(16777217) == 16777216 else "<d"


def crc8(data, value=0):
    for byte in data:
        value = _CRC[value ^ byte]
    return value


def _hex(value, width):
    if width not in (2, 8) or type(value) is not int or not 0 <= value < 16 ** width:
        raise ValueError("hex range")
    return (("%02X" if width == 2 else "%08X") % value).encode("ascii")


def _unhex(data, width):
    if len(data) != width or any(c not in _HEX for c in data):
        raise ValueError("hex syntax")
    return int(data, 16)


def frame(kind, payload=b""):
    if not isinstance(kind, bytes) or len(kind) != 1 or kind[0] not in _KINDS:
        raise ValueError("frame kind")
    if not isinstance(payload, bytes):
        raise ValueError("frame payload")
    if any(c < 33 or c > 125 or c == 42 for c in payload):
        raise ValueError("frame alphabet")
    return _frame(kind, payload)


def _frame(kind, payload):
    # Internal encoders already guarantee the alphabet; avoid rescanning TX.
    size = len(payload) + 6
    if size > MAX_FRAME:
        raise ValueError("frame length")
    encoded = bytearray(size)
    encoded[0], encoded[1] = 126, kind[0]
    encoded[2:-4] = payload
    encoded[-4] = 42
    encoded[-3:-1] = _hex(crc8(memoryview(encoded)[1:-4]), 2)
    encoded[-1] = 10
    # The owner freezes this buffer until TX/replay finishes; no second full copy.
    return encoded


def unframe(data):
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise ValueError("frame type")
    size = len(data)
    if size < 6 or data[size - 1] != 10:
        raise ValueError("frame ending")
    # Some terminal output paths cook LF into CRLF. CR is not part of the CRC.
    cooked = 1 if data[size - 2] == 13 else 0
    star = size - 4 - cooked
    if size - cooked > MAX_FRAME or star < 2 or data[0] != 126 or data[star] != 42:
        raise ValueError("frame envelope")
    kind = bytes(data[1:2])
    if kind[0] not in _KINDS or any(c < 33 or c > 125 or c == 42 for c in memoryview(data)[2:star]):
        raise ValueError("frame alphabet")
    expected = _unhex(bytes(data[star + 1:star + 3]), 2)
    if crc8(memoryview(data)[1:star]) != expected:
        raise ValueError("frame checksum")
    return kind, bytes(data[2:star])


class Decoder:
    """One fixed buffer; push one byte at a time, with immediate '~' resync."""

    def __init__(self, max_frame=MAX_FRAME):
        if type(max_frame) is not int or not 6 <= max_frame <= MAX_FRAME:
            raise ValueError("decoder capacity")
        self.buffer = bytearray(max_frame + 1)  # one optional CR
        self.capacity = max_frame
        self.used = 0
        self.star = self.checksum = 0

    def push(self, byte):
        if type(byte) is not int or not 0 <= byte <= 255:
            raise ValueError("decoder byte")
        if byte == 126:
            self.buffer[0] = byte
            self.used = 1
            self.star = self.checksum = 0
            return None
        if not self.used:
            return None
        if self.used == len(self.buffer):
            self.used = 0
            return None
        self.buffer[self.used] = byte
        self.used += 1
        if not self.star:
            if byte == 42:
                self.star = self.used - 1
            elif byte != 10 and byte != 13:
                self.checksum = _CRC[self.checksum ^ byte]
        if byte == 10:
            data = memoryview(self.buffer)[:self.used]
            self.used = 0
            size = len(data) - (1 if data[-2] == 13 else 0)
            if size > self.capacity or self.star < 2 or self.star != size - 4 or data[1] not in _KINDS:
                return None
            try:
                expected = _unhex(bytes(data[self.star + 1:self.star + 3]), 2)
                if expected == self.checksum:
                    return bytes(data[1:2]), bytes(data[2:self.star])
            except ValueError:
                return None
            return None
        if byte == 13 and not self.star:
            self.used = 0
        if byte < 33 and byte != 13 or byte > 126:
            self.used = 0
        return None


def _utf8_count(data):
    index = 0
    count = 0
    while index < len(data):
        first = data[index]
        if first < 128:
            size = 1
        elif 194 <= first <= 223:
            size = 2
        elif 224 <= first <= 239:
            size = 3
        elif 240 <= first <= 244:
            size = 4
        else:
            raise ValueError("UTF-8 lead")
        if index + size > len(data):
            raise ValueError("UTF-8 truncated")
        for offset in range(1, size):
            if not 128 <= data[index + offset] <= 191:
                raise ValueError("UTF-8 continuation")
        if size >= 3:
            second = data[index + 1]
            if first == 224 and second < 160 or first == 237 and second >= 160:
                raise ValueError("UTF-8 non-scalar")
            if first == 240 and second < 144 or first == 244 and second >= 144:
                raise ValueError("UTF-8 range")
        index += size
        count += 1
        if count > MAX_TEXT_CHARS:
            raise ValueError("text characters")
    return count


def _number_syntax(token, floating=False):
    if not token or len(token) > (24 if floating else 11):
        raise ValueError("number length")
    pos = 1 if token[0] == 45 else 0
    start = pos
    while pos < len(token) and 48 <= token[pos] <= 57:
        pos += 1
    if pos == start or pos - start > 1 and token[start] == 48:
        raise ValueError("number integer part")
    if floating and pos < len(token) and token[pos] == 46:
        pos += 1
        start = pos
        while pos < len(token) and 48 <= token[pos] <= 57:
            pos += 1
        if pos == start:
            raise ValueError("number fraction")
    if floating and pos < len(token) and token[pos] in (69, 101):
        pos += 1
        if pos < len(token) and token[pos] in (43, 45):
            pos += 1
        start = pos
        while pos < len(token) and 48 <= token[pos] <= 57:
            pos += 1
        if not 1 <= pos - start <= 3:
            raise ValueError("number exponent")
    if pos != len(token):
        raise ValueError("number suffix")


def encode_value(kind, value):
    if kind == "i":
        if type(value) is not int or not -2147483648 <= value <= 2147483647:
            raise ValueError("int32 range")
        return str(value).encode("ascii")
    if kind == "f":
        if type(value) not in (int, float):
            raise ValueError("float type")
        try:
            number = float(value)
        except (ValueError, OverflowError):
            raise ValueError("float range")
        if not isfinite(number):
            raise ValueError("float finite")
        return binascii.b2a_base64(pack(_FLOAT_FORMAT, number)).rstrip(b"=\n")
    if kind == "b":
        if type(value) is not bool:
            raise ValueError("bool type")
        return b"1" if value else b"0"
    if kind == "s":
        if not isinstance(value, str):
            raise ValueError("text type")
        data = value.encode("utf-8")
        if len(data) > MAX_TEXT_BYTES:
            raise ValueError("text bytes")
        _utf8_count(data)
        return binascii.b2a_base64(data).rstrip(b"\n")
    raise ValueError("point type")


def decode_value(kind, token):
    if not isinstance(token, bytes):
        raise ValueError("value token")
    if kind == "i":
        _number_syntax(token)
        number = int(token)
        encode_value(kind, number)
        return number
    if kind == "f":
        if len(token) not in (6, 11):
            raise ValueError("float length")
        try:
            data = binascii.a2b_base64(token + (b"==" if len(token) == 6 else b"="))
        except Exception:
            raise ValueError("float base64")
        if len(data) not in (4, 8) or binascii.b2a_base64(data).rstrip(b"=\n") != token:
            raise ValueError("float canonical")
        number = unpack("<f" if len(data) == 4 else "<d", data)[0]
        if not isfinite(number):
            raise ValueError("float finite")
        return number
    if kind == "b":
        if token not in (b"0", b"1"):
            raise ValueError("bool token")
        return token == b"1"
    if kind == "s":
        if len(token) > 344 or len(token) % 4:
            raise ValueError("base64 length")
        try:
            data = binascii.a2b_base64(token)
        except Exception:
            raise ValueError("base64 syntax")
        if binascii.b2a_base64(data).rstrip(b"\n") != token:
            raise ValueError("base64 canonical")
        if len(data) > MAX_TEXT_BYTES:
            raise ValueError("text bytes")
        _utf8_count(data)
        return data.decode("utf-8")
    raise ValueError("point type")


def hello(schema):
    return frame(b"H", _hex(VERSION, 2) + _hex(schema, 8))


def info(schema, ticket):
    return frame(b"h", _hex(VERSION, 2) + _hex(schema, 8) + _hex(ticket, 8))


def read(ticket):
    return frame(b"?", _hex(ticket, 8))


def write(ticket, index, kind, value):
    return frame(b"=", _hex(ticket, 8) + _hex(index, 2) + b":" + encode_value(kind, value))


def snapshot_layout(kinds):
    if not 1 <= len(kinds) <= MAX_POINTS or any(kind not in ("i", "f", "b", "s") for kind in kinds):
        raise ValueError("point types")
    numeric = tuple(index for index in range(len(kinds)) if kinds[index] != "s")
    texts = tuple(index for index in range(len(kinds)) if kinds[index] == "s")
    codes = {"i": "i", "f": _FLOAT_FORMAT[1], "b": "B"}
    return "<" + "".join(codes[kinds[index]] for index in numeric), numeric, texts


def snapshot(ticket, kinds, values, _layout=None):
    if not 1 <= len(kinds) <= MAX_POINTS or len(kinds) != len(values):
        raise ValueError("point count")
    fmt, numeric, texts = _layout or snapshot_layout(kinds)
    numbers = []
    for index in numeric:
        kind, value = kinds[index], values[index]
        if kind == "f":
            if type(value) not in (int, float) or not isfinite(float(value)):
                raise ValueError("float finite")
        elif kind == "i":
            if type(value) is not int or not -2147483648 <= value <= 2147483647:
                raise ValueError("int32 range")
        elif type(value) is not bool:
            raise ValueError("bool type")
        numbers.append(value)
    # One C-level pack and Base64 operation for every numeric point together.
    tokens = [binascii.b2a_base64(pack(fmt, *numbers)).rstrip(b"\n")] if numeric else []
    for index in texts:
        tokens.append(encode_value("s", values[index]))
    payload = _hex(ticket, 8) + b":" + b",".join(tokens)
    del tokens
    return _frame(b"!", payload)


def error(ticket, code):
    if not isinstance(code, str) or len(code) != 1 or code not in "VCQDPIRT":
        raise ValueError("error code")
    return frame(b"-", _hex(ticket, 8) + code.encode("ascii"))


def response(data, kinds):
    kind, body = unframe(data)
    if kind == b"h" and len(body) == 18:
        return {"kind": "h", "version": _unhex(body[:2], 2),
                "schema": _unhex(body[2:10], 8), "ticket": _unhex(body[10:], 8)}
    if kind == b"-" and len(body) == 9 and chr(body[8]) in "VCQDPIRT":
        return {"kind": "-", "ticket": _unhex(body[:8], 8), "code": chr(body[8])}
    if kind == b"!" and len(body) >= 9 and body[8] == 58:
        tokens = body[9:].split(b",")
        _, numeric, texts = snapshot_layout(kinds)
        if len(tokens) != len(texts) + bool(numeric):
            raise ValueError("point count")
        values = [None] * len(kinds)
        if numeric:
            try:
                data = binascii.a2b_base64(tokens[0])
            except Exception:
                raise ValueError("numeric base64")
            if binascii.b2a_base64(data).rstrip(b"\n") != tokens[0]:
                raise ValueError("numeric canonical")
            ni, nf, nb = kinds.count("i"), kinds.count("f"), kinds.count("b")
            if len(data) == ni * 4 + nf * 4 + nb:
                float_code = "f"
            elif len(data) == ni * 4 + nf * 8 + nb:
                float_code = "d"
            else:
                raise ValueError("numeric length")
            codes = {"i": "i", "f": float_code, "b": "B"}
            numbers = unpack("<" + "".join(codes[kinds[index]] for index in numeric), data)
            for index, value in zip(numeric, numbers):
                if kinds[index] == "f" and not isfinite(value):
                    raise ValueError("float finite")
                if kinds[index] == "b":
                    if value not in (0, 1):
                        raise ValueError("bool token")
                    value = bool(value)
                values[index] = value
        for position, index in enumerate(texts):
            values[index] = decode_value("s", tokens[position + bool(numeric)])
        return {"kind": "!", "ticket": _unhex(body[:8], 8), "values": values}
    raise ValueError("response shape")


class ReferenceDevice:
    """In-memory transaction oracle. Production binding and TX belong to M3/M4."""

    def __init__(self, schema, ticket, kinds, writable, values):
        info(schema, ticket)
        self.layout = snapshot_layout(kinds)
        snapshot(ticket, kinds, values, self.layout)
        if len(writable) != len(kinds) or any(type(item) is not bool for item in writable):
            raise ValueError("point permissions")
        self.schema = schema
        self.ticket = ticket
        self.kinds = tuple(kinds)
        self.writable = tuple(writable)
        self.values = list(values)
        self.enabled = False
        self.last_request = None
        self.last_ticket = None
        self.last_reply = None

    def accept(self, data):
        kind, body = unframe(data)
        return self.accept_decoded(kind, body)

    def accept_decoded(self, kind, body):
        """Internal path for a Decoder result whose CRC has already passed."""
        if kind == b"H":
            if len(body) != 10:
                raise ValueError("hello shape")
            if _unhex(body[:2], 2) != VERSION:
                self.enabled = False
                return error(0, "V")
            if _unhex(body[2:], 8) != self.schema:
                self.enabled = False
                return error(0, "C")
            self.enabled = True
            return info(self.schema, self.ticket)
        if kind not in (b"?", b"=") or len(body) < 8:
            raise ValueError("request shape")
        ticket = _unhex(body[:8], 8)
        if not self.enabled:
            return error(ticket, "C")
        key = (kind, body)
        if ticket == self.last_ticket:
            return self.last_reply if key == self.last_request else error(ticket, "D")
        if ticket != self.ticket:
            return error(ticket, "Q")

        values = list(self.values)
        code = None
        if kind == b"?":
            if len(body) != 8:
                code = "P"
        elif len(body) < 11 or body[10] != 58:
            code = "P"
        else:
            try:
                index = _unhex(body[8:10], 2)
            except ValueError:
                code = "P"
            if code is None:
                if index >= len(self.kinds):
                    code = "I"
                elif not self.writable[index]:
                    code = "R"
                else:
                    try:
                        values[index] = decode_value(self.kinds[index], body[11:])
                    except (ValueError, OverflowError):
                        code = "T"
        try:
            reply = error(ticket, code) if code else snapshot(ticket, self.kinds, values, self.layout)
        except (ValueError, OverflowError):
            reply = error(ticket, "T")
            code = "T"
        # Prepare the entire reply before committing a write or consuming a ticket.
        if code is None:
            self.values = values
        self.last_request, self.last_ticket, self.last_reply = key, ticket, reply
        self.ticket = (ticket + 1) & 0xFFFFFFFF
        return reply
