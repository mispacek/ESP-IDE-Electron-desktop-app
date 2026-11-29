"""Periodic push prototype. No request/response telemetry or growing queue.

Adapters must return immediately when RX/TX is unavailable. Stdio adapters
still need qualification for each firmware; POLLOUT alone is insufficient.
"""

import binascii
from math import isfinite
from struct import calcsize, pack_into


class Snapshot:
    """Compile a schema once. Reuse a fixed numeric frame until TX completes."""

    def __init__(self, get, kinds, initial):
        self.kinds = tuple(kinds)
        self.layout = get("snapshot_layout")(kinds)
        self.reference = get("snapshot")
        self.crc8, self.hex = get("crc8"), get("_hex")
        self.digits = b"0123456789ABCDEF"
        self.ticket = None
        self.float_only = all(kind == "f" for kind in kinds)
        self.floats = tuple(i for i, kind in enumerate(kinds) if kind == "f")
        self.integers = tuple(i for i, kind in enumerate(kinds) if kind == "i")
        self.booleans = tuple(i for i, kind in enumerate(kinds) if kind == "b")
        self.reference(0, kinds, initial, self.layout)  # Full startup validation.
        self.numeric = not self.layout[2]
        if self.numeric:
            self.raw = bytearray(calcsize(self.layout[0]))
            self.payload_size = 4 * ((len(self.raw) + 2) // 3)
            self.frame = bytearray(b"~!00000000:" + b"A" * self.payload_size + b"*00\n")
            self.view = memoryview(self.frame)

    def prepare(self, ticket, values):
        if len(values) != len(self.kinds):
            raise ValueError("point count")
        if not self.numeric:
            return memoryview(self.reference(ticket, self.kinds, values, self.layout))
        if self.float_only:
            if not all(map(isfinite, values)):
                raise ValueError("float finite")
        else:
            for i in self.floats:
                if not isfinite(values[i]):
                    raise ValueError("float finite")
            for i in self.integers:
                if type(values[i]) is not int or not -2147483648 <= values[i] <= 2147483647:
                    raise ValueError("int32 range")
            for i in self.booleans:
                if type(values[i]) is not bool:
                    raise ValueError("bool type")
        pack_into(self.layout[0], self.raw, 0, *values)
        encoded = binascii.b2a_base64(self.raw)
        if ticket != self.ticket:
            self.frame[2:10] = self.hex(ticket, 8)
            self.header_crc = self.crc8(self.view[1:11])
            self.ticket = ticket
        self.frame[11:-4] = memoryview(encoded)[:-1]
        checksum = self.crc8(self.view[11:-4], self.header_crc)
        self.frame[-3] = self.digits[checksum >> 4]
        self.frame[-2] = self.digits[checksum & 15]
        return self.view


class Runtime:
    """Push snapshots at period_ms. tick mutates supplied values on valid writes.

    Returns the applied (index, value), so generated code can update variables
    immediately at the block. A snapshot prepared in this call includes it.
    """

    def __init__(self, codec, adapter, schema, ticket, kinds, writable, values,
                 period_ms=100, rx_budget=2, tx_budget=32, clock=None, timing=False, capture=None):
        if period_ms not in (100, 250, 500, 1000):
            raise ValueError("period")
        if len(writable) != len(kinds) or any(type(item) is not bool for item in writable):
            raise ValueError("permissions")
        if rx_budget < 1 or tx_budget < 1:
            raise ValueError("I/O budget")
        if clock is None:
            import time
            clock = time
        get = codec.__getitem__ if isinstance(codec, dict) else lambda name: getattr(codec, name)
        self.encoder = Snapshot(get, kinds, values)
        self.info, self.error = get("info"), get("error")
        self.hex, self.crc8 = get("_hex"), get("crc8")
        self.unhex, self.decode = get("_unhex"), get("decode_value")
        self.version, self.schema, self.ticket = get("VERSION"), schema, ticket
        initial_info = self.info(schema, ticket)
        self.hello_body = bytes(initial_info[2:12])
        self.reply_prefix = bytes(initial_info[:12])
        self.reply_crc = self.crc8(memoryview(initial_info)[1:12])
        self.ticket_text = self.hex(ticket, 8)
        limits = {"i": 11, "f": 11, "b": 1, "s": 344}
        self.decoder = get("Decoder")(max(16, 17 + max(limits[k] for k in kinds)))
        self.adapter, self.clock = adapter, clock
        self.capture = capture
        self.kinds, self.writable = tuple(kinds), tuple(writable)
        self.period_ms, self.rx_budget, self.tx_budget = period_ms, rx_budget, tx_budget
        self.next_due = clock.ticks_ms()
        self.enabled = False
        self.pending = self.control = None
        self.message = None
        self.offset = 0
        self.last_ticket = self.last_body = self.last_reply = None
        self.timing = timing
        self.rx_max_us = self.prepare_max_us = self.tx_max_us = 0
        self.frames = self.errors = 0

    def acknowledgment(self, ticket_text):
        reply = bytearray(self.reply_prefix + ticket_text + b"*00\n")
        checksum = self.crc8(ticket_text, self.reply_crc)
        digits = b"0123456789ABCDEF"
        reply[-3], reply[-2] = digits[checksum >> 4], digits[checksum & 15]
        return reply

    def receive(self, kind, body, values):
        if kind == b"H":
            if len(body) != 10:
                return None
            if body == self.hello_body:
                self.enabled = True
                self.control = self.acknowledgment(self.ticket_text)
                self.next_due = self.clock.ticks_ms()
            elif self.unhex(body[:2], 2) != self.version:
                self.enabled = False
                self.control = self.error(0, "V")
            elif self.unhex(body[2:], 8) != self.schema:
                self.enabled = False
                self.control = self.error(0, "C")
            return None
        if kind != b"=" or len(body) < 8:
            return None  # Telemetry is pushed: no '?' requests.
        ticket_text = body[:8]
        ticket = self.ticket if ticket_text == self.ticket_text else self.unhex(ticket_text, 8)
        if not self.enabled:
            self.control = self.error(ticket, "C")
            return None
        if ticket == self.last_ticket:
            self.control = self.last_reply if body == self.last_body else self.error(ticket, "D")
            return None
        if ticket != self.ticket:
            self.control = self.error(ticket, "Q")
            return None
        code = None
        index, value = None, None
        if len(body) < 11 or body[10] != 58:
            code = "P"
        else:
            try:
                index = self.unhex(body[8:10], 2)
            except ValueError:
                code = "P"
            if code is None:
                if index >= len(self.kinds):
                    code = "I"
                elif not self.writable[index]:
                    code = "R"
                else:
                    try:
                        value = self.decode(self.kinds[index], body[11:])
                    except (ValueError, OverflowError):
                        code = "T"
        next_ticket = (ticket + 1) & 0xFFFFFFFF
        next_text = self.hex(next_ticket, 8)
        # Allocate the acknowledgment before applying the write.
        reply = self.error(ticket, code) if code else self.acknowledgment(next_text)
        if code is None:
            values[index] = value
        self.ticket, self.ticket_text = next_ticket, next_text
        self.last_ticket, self.last_body, self.last_reply = ticket, body, reply
        self.control = reply
        return (index, value) if code is None else None

    def tick(self, values):
        started = self.clock.ticks_us() if self.timing else 0
        change = None
        received = False
        if self.control is None and self.message is not None:
            message, self.message = self.message, None
            received = True
            try:
                change = self.receive(message[0], message[1], values)
            except ValueError:
                pass
        elif self.control is None:
            for _ in range(self.rx_budget):
                byte = self.adapter.read_byte()
                if byte is None:
                    break
                received = True
                message = self.decoder.push(byte)
                if message is not None:
                    self.message = message
                    break
        if self.timing:
            self.rx_max_us = max(self.rx_max_us, self.clock.ticks_diff(self.clock.ticks_us(), started))
            started = self.clock.ticks_us()
        if self.pending is None:
            if self.control is not None:
                self.pending, self.control = memoryview(self.control), None
            elif self.enabled and not received:
                # Keep packet parsing and snapshot preparation in separate calls.
                # The complete snapshot is still captured and encoded at once.
                now = self.clock.ticks_ms()
                if self.clock.ticks_diff(now, self.next_due) >= 0:
                    self.next_due = self.clock.ticks_add(now, self.period_ms)
                    try:
                        if self.capture is not None:
                            self.capture(values)
                        self.pending = self.encoder.prepare(self.ticket, values)
                        self.frames += 1
                    except (ValueError, TypeError, OverflowError):
                        self.errors += 1
            self.offset = 0
        if self.timing:
            self.prepare_max_us = max(self.prepare_max_us, self.clock.ticks_diff(self.clock.ticks_us(), started))
            started = self.clock.ticks_us()
        if self.pending is not None:
            chunk = self.pending[self.offset:self.offset + self.tx_budget]
            sent = self.adapter.try_write(chunk)
            if sent is not None:
                if not 0 <= sent <= len(chunk):
                    raise ValueError("adapter write count")
                self.offset += sent
            if self.offset == len(self.pending):
                self.pending = None
        if self.timing:
            self.tx_max_us = max(self.tx_max_us, self.clock.ticks_diff(self.clock.ticks_us(), started))
        return change
