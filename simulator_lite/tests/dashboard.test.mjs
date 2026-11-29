import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {randomBytes} from 'node:crypto';
import {DashboardChannel} from '../core/dashboard-channel.js';
import * as wire from '../../esp_ide_v2/js/dashboard_protocol.js';

if (!isMainThread) {
  const {loadMicroPython} = await import('../vendor/micropython.mjs');
  const channel = new DashboardChannel(workerData.buffer);
  const mp = await loadMicroPython({url: new URL('../vendor/micropython.wasm', import.meta.url).href,
    linebuffer: false, stdout: bytes => parentPort.postMessage(new TextDecoder().decode(bytes)), stderr: bytes => parentPort.postMessage(new TextDecoder().decode(bytes))});
  mp.registerJsModule('simhw', {dashboard_read_byte: () => channel.readByte(), random_hex: size => randomBytes(size).toString('hex')});
  mp.FS.mkdirTree('/lib');
  for (const [source, target] of [
    ['../filesystem/espide_dashboard.py', 'espide_dashboard.py'],
    ['../runtime/dashboard-transport.py', '_simulator_dashboard_transport.py'],
  ]) mp.FS.writeFile('/lib/' + target, await readFile(new URL(source, import.meta.url)));
  parentPort.postMessage({ready: true});
  // This synchronous loop cannot process Node Worker messages. Commands must
  // cross the real shared-memory channel while Python continues executing.
  mp.runPython(`
import sys, time
sys.path.insert(0, '/lib')
import _simulator_dashboard_transport
import os
assert len(os.urandom(4)) == 4
from espide_dashboard import Dashboard, Bus
namespace = {'value': 7}
d = Dashboard(namespace, (('value', 'i', 'inout'),), 42, 50, ticket=123)
until = time.ticks_add(time.ticks_ms(), 6000)
while time.ticks_diff(until, time.ticks_ms()) > 0:
    d.update()
`);
} else {
  const channel = new DashboardChannel();
  const receiver = new DashboardChannel(channel.buffer);
  assert.equal(receiver.readByte(), null);
  for (let pass = 0; pass < 10; pass++) {
    const text = 'abc'.repeat(3000);
    channel.write(text);
    assert.throws(() => channel.write(text), /full/);
    let result = '';
    for (let byte; (byte = receiver.readByte()) !== null;) result += String.fromCharCode(byte);
    assert.equal(result, text);
  }
  const worker = new Worker(new URL(import.meta.url), {workerData: {buffer: channel.buffer}});
  const decoder = new wire.Decoder(), replies = [];
  let error;
  worker.on('error', value => {error = value;});
  worker.on('message', data => {
    if (typeof data !== 'string') return;
    for (const byte of new TextEncoder().encode(data)) {
      const item = decoder.push(byte);
      if (item) replies.push(wire.response(wire.frame(item.kind, item.payload), ['i']));
    }
  });
  async function waitFor(predicate) {
    const deadline = Date.now() + 4000;
    while (!predicate()) {
      if (error) throw error;
      if (Date.now() > deadline) throw new Error('Dashboard Worker timeout: ' + JSON.stringify(replies));
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
  try {
    channel.write(wire.hello(42));
    await waitFor(() => replies.some(reply => reply.kind === 'h' && reply.ticket === 123));
    await waitFor(() => replies.some(reply => reply.kind === '!' && reply.values[0] === 7));
    channel.write(wire.write(123, 0, 'i', 91));
    await waitFor(() => replies.some(reply => reply.kind === 'h' && reply.ticket === 124));
    await waitFor(() => replies.some(reply => reply.kind === '!' && reply.values[0] === 91));
    channel.write(wire.frame('H'));
    await waitFor(() => replies.filter(reply => reply.kind === 'h' && reply.ticket === 124).length === 2);
    const count = replies.length;
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal(replies.length, count, 'Stopped dashboard must stop publishing');
    channel.write(wire.hello(42));
    await waitFor(() => replies.length > count && replies.at(-1).kind === '!');
  } finally {await worker.terminate();}
  console.log('simulator_lite dashboard.test.mjs: OK');
}
