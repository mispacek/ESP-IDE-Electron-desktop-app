"""Host helpers for the small v3 library; never copied to the board."""
from pathlib import Path
import sys
from struct import unpack_from

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
from espide_dashboard import VERSION, Decoder, base64, unbase64, frame, checked, decode_value, FLOAT, pack


def hello(schema):
    return frame(b"H", ("%02X%08X" % (VERSION, schema)).encode())


def write(ticket, index, kind, value):
    checked(kind, value)
    if kind == "f":
        token = base64(pack("<" + FLOAT, value)).rstrip(b"=")
    elif kind == "s":
        token = base64(value.encode("utf-8"))
    else:
        token = ("1" if value is True else "0" if value is False else str(value)).encode()
    return frame(b"=", ("%08X%02X:" % (ticket, index)).encode() + token)


def response(data, kinds):
    if not data.startswith(b"<deb") or not data.endswith(b"<end>") or data[5] != 62:
        raise ValueError("envelope")
    kind, body = chr(data[4]), data[6:-5]
    if kind == "h" and len(body) == 18:
        return dict(kind=kind, version=int(body[:2], 16), schema=int(body[2:10], 16), ticket=int(body[10:], 16))
    if kind == "-" and len(body) == 9:
        return dict(kind=kind, ticket=int(body[:8], 16), code=chr(body[8]))
    if kind != "!" or body[8:9] != b":":
        raise ValueError("response")
    tokens = body[9:].split(b",")
    numeric = any(k != "s" for k in kinds)
    if len(tokens) != kinds.count("s") + int(numeric):
        raise ValueError("point count")
    raw = unbase64(tokens[0]) if numeric else b""
    fixed = 4 * kinds.count("i") + kinds.count("b")
    floats = kinds.count("f")
    width = 4 if len(raw) == fixed + 4 * floats else 8
    if len(raw) != fixed + width * floats:
        raise ValueError("numeric size")
    values, offset, text = [], 0, int(numeric)
    for kind in kinds:
        if kind == "s":
            value = decode_value(kind, tokens[text])
            text += 1
        else:
            code, size = ("i", 4) if kind == "i" else ("B", 1) if kind == "b" else ("f" if width == 4 else "d", width)
            value = unpack_from("<" + code, raw, offset)[0]
            offset += size
            if kind == "b":
                if value > 1:
                    raise ValueError("bool")
                value = bool(value)
            checked(kind, value)
        values.append(value)
    return dict(kind="!", ticket=int(body[:8], 16), values=values)
