import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as p from './protocol.js';

const ticket = 0x12345678, schema = 0xA1B2C3D4;
const examples = {
  hello: p.hello(schema), info: p.info(schema, ticket), read: p.read(ticket),
  write_int: p.write(ticket, 0, 'i', 42), write_float: p.write(ticket, 1, 'f', 0.125),
  write_bool: p.write(ticket, 2, 'b', true), write_text: p.write(ticket, 3, 's', 'Žluťoučký'),
  write_empty: p.write(ticket, 3, 's', ''),
  snapshot: p.snapshot(ticket, ['i', 'f', 'b', 's'], [42, 0.125, true, 'Žluťoučký']),
  error: p.error(ticket, 'T'),
};
const bytes = text => new TextEncoder().encode(text);
function decoded(data, decoder = new p.Decoder()) {
  const found = [];
  for (const byte of bytes(data)) {
    const value = decoder.push(byte);
    if (value) found.push(value);
  }
  return found;
}

test('CRC reference and shared Python/JavaScript golden frames', () => {
  assert.equal(p.crc8(bytes('123456789')), 0xF4);
  const vectors = Object.fromEntries(readFileSync(new URL('./vectors.tsv', import.meta.url), 'ascii').trim().split(/\r?\n/).map(line => line.split('\t')));
  assert.deepEqual(Object.keys(vectors).sort(), Object.keys(examples).sort());
  for (const [name, wire] of Object.entries(examples)) {
    assert.equal(wire, vectors[name].replaceAll('\\n', '\n'), name);
    const { kind, payload } = p.unframe(wire);
    assert.equal(p.frame(kind, payload), wire);
  }
});

test('native finite floats round trip without implicit float32 narrowing', () => {
  for (const value of [-0, 0.125, Math.PI, Number.MAX_VALUE, Number.MIN_VALUE, 1.2345678901234567e-6]) {
    const token = p.encodeValue('f', value);
    assert.equal(token.length, 11);
    assert.ok(Object.is(p.decodeValue('f', token), value));
  }
  assert.equal(p.decodeValue('f', 'AAAAPg'), 0.125); // native float32
  assert.throws(() => p.decodeValue('f', 'AACAfw')); // float32 infinity
  assert.throws(() => p.decodeValue('f', 'AAAAPh')); // noncanonical unused bits
});

test('booleans, int32 endpoints, Unicode, BOM and delimiter-like text round trip', () => {
  for (const value of [-2147483648, 0, 2147483647]) assert.equal(p.decodeValue('i', p.encodeValue('i', value)), value);
  for (const value of [true, false]) assert.equal(p.decodeValue('b', p.encodeValue('b', value)), value);
  for (const value of ['', 'Žluťoučký', '\ufeffBOM', 'a,~*\r\n\0', '😀'.repeat(64)]) {
    assert.equal(p.decodeValue('s', p.encodeValue('s', value)), value);
  }
  assert.equal(p.encodeValue('s', '😀'.repeat(64)).length, 344);
});

test('strict numeric types, grammar and finite values', () => {
  for (const token of ['', '+1', '01', '.5', '1.', 'NaN', 'inf', '1e', '1e+', '1e1234', '1_0', '0x10', '1 ', '--1']) {
    assert.throws(() => p.decodeValue('f', token), undefined, token);
  }
  for (const [kind, value] of [['i', true], ['i', 2147483648], ['i', 1.5], ['f', true], ['f', NaN], ['f', Infinity], ['b', 1], ['s', 'a'.repeat(65)], ['s', '\uD800']]) {
    assert.throws(() => p.encodeValue(kind, value));
  }
});

test('invalid UTF-8 and noncanonical Base64 cannot cross the interface', () => {
  for (const raw of [[0xC0, 0xAF], [0xED, 0xA0, 0x80], [0xF4, 0x90, 0x80, 0x80], [0xF0, 0x9F], [0x80], [0xE2, 0x28, 0xA1]]) {
    assert.throws(() => p.decodeValue('s', btoa(String.fromCharCode(...raw))));
  }
  for (const token of ['Zg=', 'Zh==', 'Z g==', '!!!!', 'Zg==\n']) assert.throws(() => p.decodeValue('s', token));
});

test('all fragmentation boundaries, mixed terminal output and immediate resync', () => {
  const wire = examples.snapshot, expected = p.unframe(wire);
  for (let split = 0; split <= wire.length; split++) {
    const decoder = new p.Decoder();
    assert.deepEqual([...decoded(wire.slice(0, split), decoder), ...decoded(wire.slice(split), decoder)], [expected]);
  }
  assert.deepEqual(decoded('print without LF' + wire + '\nnoise\n~?partial' + wire + wire.replace('\n', '\r\n')), [expected, expected, expected]);
});

test('each single-bit corruption of a request is rejected', () => {
  const wire = examples.write_int;
  for (let pos = 1; pos < wire.length - 4; pos++) {
    for (let bit = 0; bit < 8; bit++) {
      const changed = wire.slice(0, pos) + String.fromCharCode(wire.charCodeAt(pos) ^ (1 << bit)) + wire.slice(pos + 1);
      assert.throws(() => p.unframe(changed));
    }
  }
});

test('bounded buffering, worst-case Unicode snapshot and oversize recovery', () => {
  const wire = p.snapshot(1, Array(32).fill('s'), Array(32).fill('😀'.repeat(64)));
  assert.equal(wire.length, p.MAX_FRAME);
  assert.deepEqual(decoded(wire), [p.unframe(wire)]);
  assert.deepEqual(decoded(wire.replace('\n', '\r\n')), [p.unframe(wire)]);
  const small = p.read(1);
  assert.deepEqual(decoded(small, new p.Decoder(small.length - 1)), []);
  assert.deepEqual(decoded('~?' + 'A'.repeat(100) + '\n' + small, new p.Decoder(small.length)), [p.unframe(small)]);
});

test('response shapes and helper ranges are checked', () => {
  assert.deepEqual(p.response(examples.snapshot, ['i', 'f', 'b', 's']).values, [42, 0.125, true, 'Žluťoučký']);
  assert.equal(p.response(examples.info, []).ticket, ticket);
  assert.equal(p.response(examples.error, []).code, 'T');
  for (const wire of [p.frame('!', '00000001:1,2'), p.frame('!', 'nothex__:1'), p.frame('h', '0100000001')]) assert.throws(() => p.response(wire, ['i']));
  for (const call of [() => p.read(true), () => p.read(2 ** 32), () => p.error(1, ''), () => p.frame('?', '~'), () => p.snapshot(1, [], [])]) assert.throws(call);
});
