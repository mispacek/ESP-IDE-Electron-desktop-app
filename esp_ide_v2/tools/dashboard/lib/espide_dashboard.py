"""ESP IDE dashboards."""
import binascii
import time
from math import isfinite
from struct import pack, unpack

VERSION = 3
MAX_FRAME = 32 * 345 + 24
FLOAT = "f" if float(16777217) == 16777216 else "d"
_text = (None, None)

def base64(data):
 return binascii.b2a_base64(data).rstrip(b"\n")

def unbase64(token):
 data = binascii.a2b_base64(token)
 if base64(data) != token: raise ValueError("base64")
 return data

def frame(kind, body=b""):
 return b"<deb" + kind + b">" + body + b"<end>"

def _ticket():
 import os
 return int.from_bytes(os.urandom(4), "little")

class Decoder:
 def __init__(self, capacity=MAX_FRAME):
  self.capacity = capacity
  self.buffer = bytearray()
  self.kind = None

 def push(self, byte):
  self.buffer.append(byte)
  if len(self.buffer) > self.capacity:
   self.buffer = self.buffer[-6:]
   self.kind = None
  if byte != 62: return None
  tag = bytes(self.buffer[-6:])
  if len(tag) == 6 and tag[:4] == b"<deb" and tag[4] in b"Hh=!-C":
   self.kind = tag[4:5]
  elif self.kind and self.buffer[-5:] == b"<end>":
   result = self.kind, bytes(self.buffer[:-5])
   self.kind = None
   self.buffer = bytearray()
   return result
  else:
   self.kind = None
  self.buffer = bytearray()
  return None

def text_bytes(value):
 global _text
 if value == _text[0]: return _text[1]
 data = value.encode()
 n = len(value)
 if n > 64: raise ValueError("string length")
 if len(data) != n:
  data.decode()
  for bad in (192, 193, 245, 246, 247):
   if bad in data: raise ValueError("UTF-8")
  for tag, lo, hi in ((b"\xe0", 160, 191), (b"\xed", 128, 159), (b"\xf0", 144, 191), (b"\xf4", 128, 143)):
   i = data.find(tag)
   while i >= 0:
    if not lo <= data[i + 1] <= hi: raise ValueError("UTF-8")
    i = data.find(tag, i + 1)
 _text = value, data
 return data

def checked(kind, value):
 if kind == "f":
  value = float(value)
  if not isfinite(value): raise ValueError("float")
 elif kind == "i":
  value = int(value)
  if not -2147483648 <= value <= 2147483647: raise ValueError("int32")
 elif kind == "b":
  if type(value) is str:
   v = value.strip().lower()
   value = False if v in ("false", "0", "no", "ne", "off", "") else True if v in ("true", "1", "yes", "ano", "on") else float(v)
  value = bool(value)
 elif kind == "s":
  return text_bytes(str(value))
 else:
  raise ValueError("type")
 return value

def decode_value(kind, token):
 if kind == "f":
  if len(token) not in (6, 11): raise ValueError("float length")
  data = unbase64(token + (b"==" if len(token) == 6 else b"="))
  value = unpack("<f" if len(data) == 4 else "<d", data)[0]
 elif kind == "s":
  value = unbase64(token).decode()
 elif kind == "b":
  if token not in (b"0", b"1"): raise ValueError("bool")
  value = token == b"1"
 else:
  if len(token) > 11: raise ValueError("int length")
  value = int(token)
  if str(value).encode() != token: raise ValueError("int syntax")
 checked(kind, value)
 return value

class Stdio:

 def __init__(self):
  import sys
  import select
  self.input = sys.stdin.buffer
  self.output = sys.stdout.buffer
  self.byte = bytearray(1)
  rx, tx = select.poll(), select.poll()
  rx.register(self.input, select.POLLIN)
  tx.register(self.output, select.POLLOUT)
  self.rx = rx.ipoll if hasattr(rx, "ipoll") else rx.poll
  self.tx = tx.ipoll if hasattr(tx, "ipoll") else tx.poll

 def read_byte(self):
  for event in self.rx(0):
   if event[1] & 1 and self.input.readinto(self.byte):
    return self.byte[0]
  return None

 def try_write(self, data):
  for event in self.tx(0):
   if event[1] & 4:
    return self.output.write(data)
  return 0

class Dashboard:

 def __init__(self, namespace, points, schema, period_ms=100,
     transport=None, clock=None, ticket=None, link=None):
  if not 1 <= len(points) <= 32 or period_ms not in (50, 100, 250, 500, 1000): raise ValueError("configuration")
  if type(schema) is not int or not 0 <= schema <= 0xFFFFFFFF: raise ValueError("schema")
  if namespace is None:
   namespace = {name: {"i": 0, "f": 0.0, "b": False, "s": ""}[kind] for name, kind, _ in points}
  self.points = tuple(points)
  names = set()
  for name, kind, direction in self.points:
   if name not in namespace or name in names or direction not in ("in", "out", "inout") or kind not in ("i", "f", "b", "s"): raise ValueError("binding")
   names.add(name)
  if ticket is None: ticket = link.ticket if link is not None else _ticket()
  self.ticket = ticket
  self.prefix = ("%02X%08X" % (VERSION, schema)).encode()
  self.format = "<" + "".join({"i": "i", "f": FLOAT, "b": "B"}[p[1]] for p in points if p[1] != "s")
  self.nums = [0] * (len(self.format) - 1)
  self.namespace = namespace
  self.clock = clock if clock is not None else time
  self.period_ms = period_ms
  self.due = self.clock.ticks_ms()
  self.reply = self.last_body = None
  self.changes = {}
  self.frames = self.errors = 0
  self.enabled = self.closed = False
  self.link = link if link is not None else Bus([self], transport=transport, ticket=ticket)

 def _ack(self):
  return frame(b"h", self.prefix + ("%08X" % self.ticket).encode())

 def receive(self, kind, body):
  if kind != b"=" or len(body) < 11 or body[10] != 58 or any(c not in b"0123456789ABCDEF" for c in body[:10]): return None
  ticket = int(body[:8], 16)
  if body == self.last_body:
   self.reply = self._ack()
   return None
  code, change = None, None
  if not self.enabled:
   code = b"C"
  elif ticket != self.ticket:
   code = b"Q"
  else:
   index = int(body[8:10], 16)
   if index >= len(self.points):
    code = b"I"
   elif self.points[index][2] == "out":
    code = b"R"
   else:
    try:
     value = decode_value(self.points[index][1], body[11:])
     change = (index, value)
    except (ValueError, TypeError, OverflowError):
     code = b"T"
  if code:
   self.reply = frame(b"-", body[:8] + code)
   return None
  self.ticket = (ticket + 1) & 0xFFFFFFFF
  self.reply = self._ack()
  self.last_body = body
  self.namespace[self.points[change[0]][0]] = change[1]
  return change

 def snapshot(self):
  numbers, texts = self.nums, []
  n = 0
  for name, kind, _ in self.points:
   value = checked(kind, self.namespace[name])
   if kind == "s":
    texts.append(base64(value))
   else:
    numbers[n] = value
    n += 1
  if numbers: texts.insert(0, base64(pack(self.format, *numbers)))
  return frame(b"!", ("%08X:" % self.ticket).encode() + b",".join(texts))

 @property
 def pending(self):
  return self.link.pending

 def update(self):
  if self.closed: return None
  self.link.poll()
  return self.link.publish(self.link.channels.index(self))

 def close(self):
  self.closed = True
  if self.link.active is not None and self.link.channels[self.link.active] is self:
   self.enabled = False
   self.link.active = None

class Bus:
 def __init__(self, configs, transport=None, clock=None, ticket=None):
  if ticket is None: ticket = _ticket()
  self.ticket = ticket
  self.channels = [c if isinstance(c, Dashboard) else
   Dashboard(None, c[2], c[0], c[1], clock=clock, link=self) for c in configs]
  self.routes = {d.prefix: i for i, d in enumerate(self.channels)}
  if not self.channels or len(self.routes) != len(self.channels): raise ValueError("dashboards")
  self.io = transport if transport is not None else Stdio()
  self.decoder = Decoder(366)
  self.active = self.selected = self.pending = self.reply = None
  self.offset = 0
  self.received = False

 def dispatch(self, kind, body):
  if kind == b"C":
   self.reply = self.config(body)
   return
  if kind == b"H":
   if body:
    index = self.routes.get(body)
    if index is None or self.channels[index].closed:
     self.reply = frame(b"-", b"00000000C")
     return
    if index != self.active:
     if self.active is not None:
      self.channels[self.active].enabled = False
     if self.selected is not None:
      self.ticket = (self.ticket + 1) & 0xFFFFFFFF
     self.active = self.selected = index
     d = self.channels[index]
     d.ticket, d.last_body = self.ticket, None
     d.enabled = True
     d.due = d.clock.ticks_ms()
   elif self.active is not None:
    self.channels[self.active].enabled = False
    self.active = None
   d = self.channels[self.selected if self.selected is not None else 0]
   self.reply = d._ack()
  elif self.active is not None:
   d = self.channels[self.active]
   change = d.receive(kind, body)
   if change is not None:
    d.changes[change[0]] = change[1]
   self.ticket = d.ticket
   self.reply, d.reply = d.reply, None

 def config(self, body):
  try:
   if len(body) != 9 or body[:1] != b"B" or any(c not in b"0123456789ABCDEF" for c in body[1:]): raise ValueError()
   offset = int(body[-8:], 16)
   if offset > 1048576: raise ValueError()
   with open("dashboard.json", "rb") as source:
    source.seek(offset)
    data = source.read(64)
   result = b"D" + base64(data)
  except (OSError, ValueError):
   result = b"E"
  return frame(b"c", body + b":" + result)

 def poll(self):
  self.received = False
  if self.reply is None:
   clock = self.channels[0].clock
   t = clock.ticks_ms()
   for _ in range(128):
    byte = self.io.read_byte()
    if byte is None: break
    self.received = True
    message = self.decoder.push(byte)
    if message:
     try:
      self.dispatch(*message)
     except (ValueError, TypeError, OverflowError):
      pass
     break
    if _ & 7 == 7 and clock.ticks_diff(clock.ticks_ms(), t): break
  if self.pending is None and self.reply is not None:
   self.pending, self.reply = memoryview(self.reply), None
   self.offset = 0
  if self.pending is not None:
   chunk = self.pending[self.offset:self.offset + 32]
   sent = self.io.try_write(chunk) or 0
   if not 0 <= sent <= len(chunk): raise ValueError("transport count")
   self.offset += sent
   if self.offset == len(self.pending):
    self.pending = None

 def take(self, index):
  d = self.channels[index]
  if d.changes:
   key = next(iter(d.changes))
   value = d.changes.pop(key)
   d.namespace[d.points[key][0]] = value
   return key, value
  return None

 def publish(self, index):
  d = self.channels[index]
  change = self.take(index)
  if self.active == index and not d.changes and not self.received and self.pending is None and self.reply is None:
   now = d.clock.ticks_ms()
   if d.clock.ticks_diff(now, d.due) >= 0:
    d.due = d.clock.ticks_add(now, d.period_ms)
    try:
     self.pending = memoryview(d.snapshot())
     self.offset = 0
     d.frames += 1
    except (ValueError, TypeError, OverflowError):
     d.errors += 1
  return change
