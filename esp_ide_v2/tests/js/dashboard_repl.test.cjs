'use strict';
const sourceDir = require('node:path').resolve(__dirname, '../../js');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const {create} = require('../../js/dashboard_repl.js');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('floating dashboard drags from the full header and preserves buttons, keyboard and resize', async t => {
  const {JSDOM} = require('../../../blockly-6.20210701.0/node_modules/jsdom');
  const dom = new JSDOM('<html><body></body></html>', {runScripts: 'outside-only'});
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = w.HTMLDialogElement.prototype.show = function () {this.open = true;};
  w.HTMLDialogElement.prototype.close = function () {this.open = false;};
  w.HTMLElement.prototype.setPointerCapture = function () {};
  w.eval(fs.readFileSync(sourceDir + '/dashboard_repl.js', 'utf8'));
  const api = w.ESPIDE_DASHBOARD_TRANSPORT;
  t.after(async () => {await api.closeDialog(); dom.window.close();});
  api.openDialog({async stop() {}}, 'about:blank', 'Close');
  api.setFloating(true);
  const dialog = w.document.querySelector('dialog'), header = dialog.firstChild.firstChild;
  assert.equal(dialog.style.boxSizing, 'border-box');
  const [title, toggle, close] = header.children, resize = dialog.firstChild.lastChild;
  Object.assign(dialog.style, {left: '200px', top: '100px', width: '480px', height: '380px'});
  dialog.getBoundingClientRect = () => Object.fromEntries(['left', 'top', 'width', 'height'].map(key => [key, parseFloat(dialog.style[key])]));
  const pointer = (target, type, x, y, button = 0) => target.dispatchEvent(new w.MouseEvent(type, {bubbles: true, button, clientX: x, clientY: y}));
  for (const target of [header, title]) {
    const before = dialog.getBoundingClientRect();
    pointer(target, 'pointerdown', 10, 10);
    pointer(header, 'pointermove', 30, 25);
    pointer(header, 'pointerup', 30, 25);
    assert.equal(parseFloat(dialog.style.left), before.left + 20);
    assert.equal(parseFloat(dialog.style.top), before.top + 15);
  }
  const position = dialog.style.left;
  for (const target of [toggle, close]) {
    pointer(target, 'pointerdown', 10, 10);
    pointer(header, 'pointermove', 50, 50);
    pointer(header, 'pointerup', 50, 50);
    target.dispatchEvent(new w.KeyboardEvent('keydown', {bubbles: true, key: 'ArrowRight'}));
    assert.equal(dialog.style.left, position);
  }
  title.dispatchEvent(new w.KeyboardEvent('keydown', {bubbles: true, key: 'ArrowRight'}));
  assert.equal(parseFloat(dialog.style.left), parseFloat(position) + 4);
  pointer(resize, 'pointerdown', 10, 10);
  pointer(resize, 'pointermove', 40, 30);
  pointer(resize, 'pointerup', 40, 30);
  assert.equal(dialog.style.width, '510px');
  assert.equal(dialog.style.height, '400px');
  toggle.click();
  assert.equal(api.windowState().floating, false);
  pointer(header, 'pointerdown', 10, 10);
  pointer(header, 'pointermove', 40, 30);
  pointer(header, 'pointerup', 40, 30);
  assert.equal(dialog.style.left, '0px');
  close.click();
  await api.closeDialog();
  assert.equal(w.document.querySelector('dialog'), null);
});

function fixture(link) {
  if (link === 'simulator') {
    const source = fs.readFileSync(sourceDir + '/../../simulator_lite/ide-bridge.js', 'utf8');
    const Class = vm.runInNewContext(source.slice(source.indexOf('class SimulatorFrameTransport'), source.indexOf('\nlet singleton =')) + '\nSimulatorFrameTransport',
      {CTRL_C: '\x03', CTRL_D: '\x04'});
    const dev = Object.create(Class.prototype), sent = [];
    Object.assign(dev, {dashboardSupported: true, programRunning: true, _session: 1, fm_in_buffer: '', mute_terminal: false,
      _request: async (type, payload) => {sent.push(payload.data);}});
    const context = {getDriver: () => dev, getLink: () => link, isConnected: () => true, isBusy: () => false};
    return {dev, sent, context, bridge: create(context)};
  }
  const files = {
    usb: ['repl_web_usb_serial.js', 'MicroPythonSerial'],
    ble: ['repl_web_bluetooth_serial.js', 'MicroPythonBLE'],
    ws: ['repl_web_websocket.js', 'MicroPythonWebREPL']
  };
  const [file, name] = files[link];
  const Driver = vm.runInNewContext(fs.readFileSync(sourceDir + '/' + file, 'utf8') + '\n' + name,
    {window: {}, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, console,
      setTimeout, clearTimeout, WebSocket: {OPEN: 1}});
  const dev = new Driver({write() {}, writeln() {}}), sent = [];
  if (link === 'usb') {
    dev.port = {};
    dev.writer = {async write(bytes) { sent.push(new TextDecoder().decode(bytes)); }};
  } else if (link === 'ble') {
    dev.device = {gatt: {connected: true}};
    dev.tx = {properties: {write: true}, async writeValue(bytes) {
      sent.push(new TextDecoder().decode(bytes));
    }};
  } else {
    dev.connected = true;
    dev.socket = {readyState: 1, send(text) {sent.push(text);}};
  }
  const context = {getDriver: () => dev, getLink: () => link, isConnected: () => true, isBusy: () => false};
  return {dev, sent, context, bridge: create(context)};
}

for (const link of ['usb', 'ble', 'ws', 'simulator']) {
  test(`${link}: actual driver sends frames and resumes ordinary REPL after release`, async () => {
    const f = fixture(link), data = [], original = f.dev.sendData;
    f.dev.fmEnable(false);
    const lease = f.bridge.acquire({onData: text => data.push(text), onLost: assert.fail,
      onStop: async () => lease.release()});
    try {
      assert.throws(() => f.bridge.acquire({}), {code: 'BUSY'});
      await assert.rejects(f.dev.sendData('injected REPL'), {code: 'DASHBOARD_BUSY'});
      f.dev.fm_in_buffer = '<debh>030000007B00000001<end>';
      await wait(25);
      assert.deepEqual(data, ['<debh>030000007B00000001<end>']);
      await lease.send('<debH>030000007B<end>');
      assert.equal(f.sent.join(''), '<debH>030000007B<end>');
    } finally { await f.bridge.stop(); }
    assert.equal(f.dev.sendData, original);
    assert.equal(Object.hasOwn(f.dev, 'sendData'), false);
    assert.equal(f.dev.fm_buf_enabled, false);
    assert.equal(f.dev.mute_terminal, false);
    await assert.rejects(lease.send('late write'), {code: 'SESSION_ENDED'});
    await f.dev.sendData('normal REPL');
    assert.equal(f.sent.join('').endsWith('normal REPL'), true);
  });
}

test('simulator requires a running shared-memory runtime and releases on restart', async () => {
  const f = fixture('simulator');
  f.dev.dashboardSupported = false;
  assert.throws(() => f.bridge.acquire({}), /shared memory/);
  f.dev.dashboardSupported = true;
  f.dev.programRunning = false;
  assert.throws(() => f.bridge.acquire({}), /shared memory/);
  f.dev.programRunning = true;
  let lost;
  f.bridge.acquire({onData() {}, onLost: error => {lost = error;}});
  f.dev._session++;
  await wait(30);
  assert.equal(lost.code, 'SESSION_ENDED');
  assert.equal(f.bridge.isActive(), false);
  assert.equal(f.dev.mute_terminal, false);
});

test('changing the active connection rejects stale writes and releases the old driver', async () => {
  const f = fixture('usb');
  let lost;
  const lease = f.bridge.acquire({onData: assert.fail, onStop() {}, onLost: error => {lost = error;}});
  try {
    f.context.getDriver = () => ({});
    await assert.rejects(lease.send('must not reach old board'), {code: 'SESSION_ENDED'});
    await wait(25);
    assert.equal(lost.code, 'SESSION_ENDED');
    assert.equal(f.bridge.isActive(), false);
    assert.equal(f.sent.length, 0);
    assert.equal(f.dev.mute_terminal, false);
  } finally { lease.release(); }
});

test('disconnect waits for dashboard cleanup, then invokes the original disconnect', async () => {
  const f = fixture('usb'), order = [];
  f.dev.disconnect = async () => order.push('disconnect');
  const original = f.dev.disconnect;
  f.bridge.acquire({onData: assert.fail, onLost: assert.fail, async onStop() {
    await wait(5); order.push('cleanup');
  }});
  await f.dev.disconnect();
  assert.deepEqual(order, ['cleanup', 'disconnect']);
  assert.equal(f.dev.disconnect, original);
  assert.equal(f.bridge.isActive(), false);
});

test('closing during preparation aborts startup and completes REPL cleanup once', async () => {
  const wire = await import('../../js/dashboard_protocol.js');
  const source = fs.readFileSync(sourceDir + '/../tools/dashboard/usb-demo.js', 'utf8');
  const start = source.indexOf('class UsbSession {');
  const end = source.indexOf('\nfunction controls(', start);
  const Session = vm.runInNewContext(source.slice(start, end) + '\nUsbSession', {
    wire, TextEncoder, TextDecoder, performance,
    encoder: new TextEncoder(), sleep: wait, stop() {},
    $: () => ({value: '100'}), setTimeout, clearTimeout
  });
  let callbacks, released = 0;
  const sent = [], bridge = {acquire(value) {
    callbacks = value;
    return {link: 'usb', async send(text) {
      sent.push(text);
      if (text === '\x01') callbacks.onData('raw REPL; CTRL-B to exit\r\n>');
      if (text === '\x04') callbacks.onData('OK\x04\x04>');
    }, release() { released++; }};
  }};
  const session = new Session(null, bridge);
  await session.open();
  const interrupted = assert.rejects(session.start([['app', 'raise Exception("must not start")']]));
  await wait(20);
  const closing = session.close();
  assert.equal(session.close(), closing);
  await closing;
  await interrupted;
  assert.equal(released, 1);
  assert.equal(sent.join('').includes('must not start'), false);
  assert.equal(sent.at(-1), '\x02');
  await assert.rejects(session.send('late write'));
});
