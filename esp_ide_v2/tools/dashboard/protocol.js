// Dashboard v2 codec. No Blockly, DOM, transport or Node dependencies.
export const VERSION = 2;
export const MAX_POINTS = 32;
export const MAX_FRAME = 14 + 345 * MAX_POINTS;
const hexPattern = /^[0-9A-F]+$/;
const encoder = new TextEncoder();
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function crc8(data) {
  let value = 0;
  for (const byte of data) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 128 ? ((value << 1) ^ 7) & 255 : value << 1;
    }
  }
  return value;
}

function hex(value, width) {
  if (!Number.isInteger(value) || value < 0 || value >= 16 ** width) throw new Error('hex range');
  return value.toString(16).toUpperCase().padStart(width, '0');
}

function unhex(value, width) {
  if (value.length !== width || !hexPattern.test(value)) throw new Error('hex syntax');
  return Number.parseInt(value, 16);
}

export function frame(kind, payload = '') {
  if (typeof kind !== 'string' || kind.length !== 1 || !'Hh?=!-'.includes(kind)) throw new Error('frame kind');
  if (typeof payload !== 'string' || /[^\x21-\x7D]|\*/.test(payload)) throw new Error('frame alphabet');
  const body = kind + payload;
  const encoded = '~' + body + '*' + hex(crc8(encoder.encode(body)), 2) + '\n';
  if (encoded.length > MAX_FRAME) throw new Error('frame length');
  return encoded;
}

export function unframe(data) {
  if (typeof data !== 'string' || !data.endsWith('\n')) throw new Error('frame ending');
  if (data.endsWith('\r\n')) data = data.slice(0, -2) + '\n';
  if (data.length < 6 || data.length > MAX_FRAME || data[0] !== '~' || data.at(-4) !== '*') throw new Error('frame envelope');
  const kind = data[1], payload = data.slice(2, -4);
  if (frame(kind, payload) !== data) throw new Error('frame checksum');
  return { kind, payload };
}

export class Decoder {
  constructor(maxFrame = MAX_FRAME) {
    if (!Number.isInteger(maxFrame) || maxFrame < 6 || maxFrame > MAX_FRAME) throw new Error('decoder capacity');
    this.buffer = new Uint8Array(maxFrame + 1);
    this.capacity = maxFrame;
    this.used = 0;
  }

  push(byte) {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw new Error('decoder byte');
    if (byte === 126) {
      this.buffer[0] = byte;
      this.used = 1;
      return null;
    }
    if (!this.used) return null;
    if (this.used === this.buffer.length) {
      this.used = 0;
      return null;
    }
    this.buffer[this.used++] = byte;
    if (byte === 10) {
      const data = String.fromCharCode(...this.buffer.subarray(0, this.used));
      this.used = 0;
      if (data.length - (data.endsWith('\r\n') ? 1 : 0) > this.capacity) return null;
      try { return unframe(data); } catch { return null; }
    }
    if ((byte < 33 && byte !== 13) || byte > 126) this.used = 0;
    return null;
  }
}

function textBytes(value) {
  if (typeof value !== 'string') throw new Error('text type');
  let count = 0;
  for (const char of value) {
    const point = char.codePointAt(0);
    if (point >= 0xD800 && point <= 0xDFFF) throw new Error('UTF-8 non-scalar');
    if (++count > 64) throw new Error('text characters');
  }
  const bytes = encoder.encode(value);
  if (bytes.length > 256) throw new Error('text bytes');
  return bytes;
}

export function encodeValue(kind, value) {
  if (kind === 'i') {
    if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) throw new Error('int32 range');
    return String(value);
  }
  if (kind === 'f') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('float finite');
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, value, true);
    return btoa(String.fromCharCode(...bytes)).replace(/=+$/, '');
  }
  if (kind === 'b') {
    if (typeof value !== 'boolean') throw new Error('bool type');
    return value ? '1' : '0';
  }
  if (kind === 's') return btoa(String.fromCharCode(...textBytes(value)));
  throw new Error('point type');
}

export function decodeValue(kind, token) {
  if (typeof token !== 'string') throw new Error('value token');
  if (kind === 'i') {
    if (token.length > 11 || !/^-?(?:0|[1-9][0-9]*)$/.test(token)) throw new Error('int32 syntax');
    const value = Number(token);
    encodeValue(kind, value);
    return value;
  }
  if (kind === 'f') {
    if (token.length !== 6 && token.length !== 11) throw new Error('float length');
    let binary;
    try { binary = atob(token + (token.length === 6 ? '==' : '=')); } catch { throw new Error('float base64'); }
    if (![4, 8].includes(binary.length) || btoa(binary).replace(/=+$/, '') !== token) throw new Error('float canonical');
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    const value = bytes.length === 4 ? view.getFloat32(0, true) : view.getFloat64(0, true);
    if (!Number.isFinite(value)) throw new Error('float finite');
    return value;
  }
  if (kind === 'b') {
    if (token !== '0' && token !== '1') throw new Error('bool token');
    return token === '1';
  }
  if (kind === 's') {
    if (token.length > 344 || token.length % 4) throw new Error('base64 length');
    let binary;
    try { binary = atob(token); } catch { throw new Error('base64 syntax'); }
    if (btoa(binary) !== token) throw new Error('base64 canonical');
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const value = utf8.decode(bytes);
    textBytes(value);
    return value;
  }
  throw new Error('point type');
}

export const hello = schema => frame('H', hex(VERSION, 2) + hex(schema, 8));
export const info = (schema, ticket) => frame('h', hex(VERSION, 2) + hex(schema, 8) + hex(ticket, 8));
export const read = ticket => frame('?', hex(ticket, 8));
export const write = (ticket, index, kind, value) => frame('=', hex(ticket, 8) + hex(index, 2) + ':' + encodeValue(kind, value));

export function snapshot(ticket, kinds, values) {
  if (kinds.length < 1 || kinds.length > MAX_POINTS || kinds.length !== values.length) throw new Error('point count');
  let size = 0;
  const texts = [];
  kinds.forEach((kind, index) => {
    const token = encodeValue(kind, values[index]);
    if (kind === 's') texts.push(token);
    else size += kind === 'f' ? 8 : kind === 'i' ? 4 : 1;
  });
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
  let offset = 0;
  kinds.forEach((kind, index) => {
    if (kind === 'f') { view.setFloat64(offset, values[index], true); offset += 8; }
    else if (kind === 'i') { view.setInt32(offset, values[index], true); offset += 4; }
    else if (kind === 'b') { view.setUint8(offset++, values[index] ? 1 : 0); }
  });
  const tokens = size ? [btoa(String.fromCharCode(...bytes)), ...texts] : texts;
  return frame('!', hex(ticket, 8) + ':' + tokens.join(','));
}

export function error(ticket, code) {
  if (typeof code !== 'string' || code.length !== 1 || !'VCQDPIRT'.includes(code)) throw new Error('error code');
  return frame('-', hex(ticket, 8) + code);
}

export function response(data, kinds) {
  const { kind, payload } = unframe(data);
  if (kind === 'h' && payload.length === 18) return {
    kind, version: unhex(payload.slice(0, 2), 2), schema: unhex(payload.slice(2, 10), 8), ticket: unhex(payload.slice(10), 8),
  };
  if (kind === '-' && payload.length === 9 && 'VCQDPIRT'.includes(payload[8])) return {
    kind, ticket: unhex(payload.slice(0, 8), 8), code: payload[8],
  };
  if (kind === '!' && payload.length >= 9 && payload[8] === ':') {
    const tokens = payload.slice(9).split(',');
    if (kinds.length < 1 || kinds.length > MAX_POINTS || kinds.some(type => !['i','f','b','s'].includes(type))) throw new Error('point types');
    const counts = { i: 0, f: 0, b: 0, s: 0 };
    kinds.forEach(type => { counts[type]++; });
    const numeric = counts.i + counts.f + counts.b > 0;
    if (tokens.length !== counts.s + Number(numeric)) throw new Error('point count');
    let view, floatBytes = 4;
    if (numeric) {
      let binary;
      try { binary = atob(tokens[0]); } catch { throw new Error('numeric base64'); }
      if (btoa(binary) !== tokens[0]) throw new Error('numeric canonical');
      if (binary.length === counts.i * 4 + counts.f * 4 + counts.b) floatBytes = 4;
      else if (binary.length === counts.i * 4 + counts.f * 8 + counts.b) floatBytes = 8;
      else throw new Error('numeric length');
      view = new DataView(Uint8Array.from(binary, char => char.charCodeAt(0)).buffer);
    }
    let offset = 0, textIndex = Number(numeric);
    const values = kinds.map(type => {
      if (type === 's') return decodeValue('s', tokens[textIndex++]);
      if (type === 'i') { const value = view.getInt32(offset, true); offset += 4; return value; }
      if (type === 'b') {
        const value = view.getUint8(offset++);
        if (value > 1) throw new Error('bool token');
        return value === 1;
      }
      const value = floatBytes === 4 ? view.getFloat32(offset, true) : view.getFloat64(offset, true);
      offset += floatBytes;
      if (!Number.isFinite(value)) throw new Error('float finite');
      return value;
    });
    return { kind, ticket: unhex(payload.slice(0, 8), 8), values };
  }
  throw new Error('response shape');
}
