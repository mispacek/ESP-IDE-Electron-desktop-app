import test from 'node:test';
import assert from 'node:assert/strict';
import * as wire from '../../js/dashboard_protocol.js';

test('marker search tolerates logs, fragmented frames and a replaced header', () => {
  const decoder = new wire.Decoder(80), found = [];
  const packet = wire.hello(123);
  const stream = 'log\r\n<deb!>unfinished' + packet + 'log' + packet;
  for (const byte of new TextEncoder().encode(stream)) {
    const item = decoder.push(byte);
    if (item) found.push(wire.frame(item.kind, item.payload));
  }
  assert.deepEqual(found, [packet, packet]);
  assert.equal(packet, '<debH>030000007B<end>');
  const bounded = new wire.Decoder(33), recovered = [];
  for (const byte of new TextEncoder().encode('x'.repeat(30) + packet)) {
    const item = bounded.push(byte);
    if (item) recovered.push(item);
  }
  assert.deepEqual(recovered, [wire.unframe(packet)]);
});

test('numeric layout and text containing markers survive without escaping frames', () => {
  const kinds = ['i', 'f', 'b', 's'];
  const values = [-2147483648, 0.125, true, 'Čapek <end> <deb!> 😀'];
  assert.deepEqual(wire.response(wire.snapshot(7, kinds, values), kinds).values, values);
  for (let i = 0; i < kinds.length; i++) {
    assert.deepEqual(wire.decodeValue(kinds[i], wire.encodeValue(kinds[i], values[i])), values[i]);
  }
  // Native float32 MCU layout: five numeric values occupy 20 binary bytes.
  const bytes = new Uint8Array(20), view = new DataView(bytes.buffer);
  [0.125, 0.75, 0.5, 0, 1].forEach((value, index) => view.setFloat32(index * 4, value, true));
  const packet = wire.frame('!', '00000007:' + btoa(String.fromCharCode(...bytes)));
  assert.equal(packet.length, 48);
  assert.deepEqual(wire.response(packet, Array(5).fill('f')).values, [0.125, 0.75, 0.5, 0, 1]);
  assert.throws(() => wire.encodeValue('s', 'a'.repeat(65)));
});
