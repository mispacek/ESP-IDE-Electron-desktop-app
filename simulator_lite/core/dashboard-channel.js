// One producer (the iframe) and one consumer (the running WASM Worker).
// Publish each complete write only after its bytes have reached shared memory.
const CAPACITY = 16384;
const HEADER_BYTES = 2 * Int32Array.BYTES_PER_ELEMENT;

export class DashboardChannel {
  constructor(buffer = new SharedArrayBuffer(HEADER_BYTES + CAPACITY)) {
    if (!(buffer instanceof SharedArrayBuffer) || buffer.byteLength !== HEADER_BYTES + CAPACITY) {
      throw new TypeError('Invalid dashboard shared buffer.');
    }
    this.buffer = buffer;
    this.positions = new Int32Array(buffer, 0, 2);
    this.bytes = new Uint8Array(buffer, HEADER_BYTES);
  }

  write(text) {
    const bytes = new TextEncoder().encode(text);
    const head = Atomics.load(this.positions, 0);
    const tail = Atomics.load(this.positions, 1);
    if (bytes.length > (tail - head - 1 + CAPACITY) % CAPACITY) {
      throw new Error('Dashboard input buffer is full.');
    }
    for (let i = 0; i < bytes.length; i++) this.bytes[(head + i) % CAPACITY] = bytes[i];
    Atomics.store(this.positions, 0, (head + bytes.length) % CAPACITY);
  }

  readByte() {
    const tail = Atomics.load(this.positions, 1);
    if (tail === Atomics.load(this.positions, 0)) return null;
    const byte = this.bytes[tail];
    Atomics.store(this.positions, 1, (tail + 1) % CAPACITY);
    return byte;
  }
}
