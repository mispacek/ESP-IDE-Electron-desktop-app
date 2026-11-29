'use strict';
const sourceDir = require('node:path').resolve(__dirname, '../../js');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const appRoot = path.resolve(sourceDir, '..');
const driverSource = fs.readFileSync(path.join(sourceDir, 'repl_web_usb_serial.js'), 'utf8');
const html = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
const handshake = ['\r\x03', '\r\x03', '\r\n', '\r\x02', '\r\x01'];

function usbFixture(reply = 'raw REPL; CTRL-B to exit\r\n>') {
  let clock = 0;
  const sent = [], waits = [], output = [];
  const bar = {style: {}};
  const context = vm.createContext({
    window: {}, console: {error() {}, warn() {}}, TextEncoder, TextDecoder,
    Uint8Array, ArrayBuffer, Date: {now: () => clock},
    document: {getElementById: () => bar},
    btoa: value => Buffer.from(value, 'binary').toString('base64'),
    setTimeout(callback, ms) {
      // The post-transfer progress animation is unrelated to wire pacing.
      if (ms !== 500) { waits.push(ms); clock += ms; queueMicrotask(callback); }
      return 1;
    }
  });
  vm.runInContext(driverSource + '\nthis.UsbDriver = MicroPythonSerial;', context);
  vm.runInContext('function delay(ms) { return new Promise(r => setTimeout(r, ms)); }', context);
  const device = new context.UsbDriver({write: text => output.push(text), writeln: text => output.push(text)});
  device.writer = {async write(bytes) {
    const value = new TextDecoder().decode(bytes);
    sent.push(value);
    if (value === '\r\x01') device.rawResponseBuffer += reply;
    else if (value === '\r\x04') device.rawResponseBuffer += 'OK\x04\x04>';
  }};
  return {context, device, sent, waits, output, bar};
}

// Exercise the real receive loop and stream cleanup, without a physical board.
function connectFixture({reply = '>>> ', timeoutMs, enabled = true, failAt} = {}) {
  const f = usbFixture();
  const options = timeoutMs === undefined ? {} : {connectReplTimeoutMs: timeoutMs};
  f.device = new f.context.UsbDriver({write: text => f.output.push(text), writeln: text => f.output.push(text + '\r\n')}, options);
  f.device.fm_buf_enabled = enabled;
  f.device.fm_in_buffer = 'stale >>>';
  f.device.rawResponseBuffer = 'stale raw REPL';
  f.device.inRawMode = true;
  const cleanup = [];
  let pendingRead;
  const queue = [];
  const emit = text => {
    const packet = {value: new TextEncoder().encode(text), done: false};
    if (pendingRead) { const resolve = pendingRead; pendingRead = null; resolve(packet); }
    else queue.push(packet);
  };
  const reader = {
    read: () => queue.length ? Promise.resolve(queue.shift()) : new Promise(resolve => { pendingRead = resolve; }),
    async cancel() { cleanup.push('reader.cancel'); if (pendingRead) pendingRead({done: true}); },
    releaseLock() { cleanup.push('reader.release'); }
  };
  const writer = {
    async write(bytes) {
      const value = new TextDecoder().decode(bytes);
      f.sent.push(value);
      if (value === '\x02' && reply) emit(reply);
    },
    async close() { cleanup.push('writer.close'); },
    releaseLock() { cleanup.push('writer.release'); }
  };
  const port = {
    async open(options) {
      assert.equal(options.baudRate, 115200);
      if (failAt === 'open') throw new Error('Failed to open serial port');
    },
    readable: {getReader: () => reader}, writable: {getWriter: () => writer},
    async close() { cleanup.push('port.close'); }
  };
  f.context.navigator = {serial: {async requestPort() {
    assert.equal(f.device.rawResponseBuffer, '');
    assert.equal(f.device.fm_in_buffer, '');
    assert.equal(f.device.inRawMode, false);
    if (failAt === 'request') throw new Error('No port selected by the user');
    return port;
  }}};
  return {...f, cleanup, emit, port};
}

const connectSequence = ['\r\x03', '\r\x03', '\r\x03\r', '\x02'];

test('USB connect clears buffers before selection and preserves the stop sequence without extra waits', async () => {
  const banner = 'MicroPython v1.29.0 on 2026-08-24; ESP32C3 module with ESP32-C3\r\nType "help()" for more information.\r\n>>> ';
  const f = connectFixture({reply: banner});
  await f.device.connect();
  assert.equal(f.device.connectReplTimeoutMs, 3000);
  assert.equal(f.device.port, f.port);
  assert.deepEqual(f.sent, connectSequence);
  assert.deepEqual(f.waits, [100, 20, 100, 50]);
  assert.equal(f.device.mute_terminal, false);
  assert.ok(f.device.fmPeek().includes('>>>'));
  assert.equal(f.cleanup.length, 0);
  // The status owns its line; the device banner and editable prompt follow it.
  assert.equal(f.output.join(''), '\x1b[32mConnected via USB - ESP IDE!\x1b[m\r\n' + banner);
  await f.device.disconnect();
});

for (const reply of ['', 'ESP-ROM booting\r\n', 'raw REPL; CTRL-B to exit\r\n>']) {
  test(`USB connect rejects an unconfirmed normal REPL (${JSON.stringify(reply)}) after 3 seconds`, async () => {
    const f = connectFixture({reply});
    await assert.rejects(f.device.connect(), {code: 'USB_REPL_NOT_CONFIRMED'});
    assert.deepEqual(f.sent, connectSequence);
    assert.equal(f.waits.reduce((a, b) => a + b, 0), 270 + 3000);
    assert.deepEqual(f.cleanup, ['reader.cancel', 'reader.release', 'writer.close', 'writer.release', 'port.close']);
    assert.equal(f.device.port, null);
    assert.equal(f.device.reader, null);
    assert.equal(f.device.writer, null);
    assert.equal(f.device.keepReading, false);
    assert.equal(f.device.mute_terminal, false);
    assert.equal(f.device.fmPeek(), '');
  });
}

test('USB connect timeout is configurable and preserves disabled file-manager collection', async () => {
  const f = connectFixture({reply: '', timeoutMs: 125, enabled: false});
  await assert.rejects(f.device.connect(), {code: 'USB_REPL_NOT_CONFIRMED'});
  assert.deepEqual(f.waits, [100, 20, 100, 50, 50, 50, 25]);
  assert.equal(f.device.fm_buf_enabled, false);
});

test('USB connect accepts a fragmented delayed prompt through the actual receive loop', async () => {
  const f = connectFixture({reply: '>', enabled: false});
  const timer = f.context.setTimeout;
  let polls = 0;
  f.context.setTimeout = (callback, ms) => timer(() => {
    if (ms === 50 && ++polls === 4) f.emit('>> ');
    callback();
  }, ms);
  await f.device.connect();
  assert.deepEqual(f.sent, connectSequence);
  assert.equal(f.device.fmPeek(), '>>> ');
  assert.equal(f.device.fm_buf_enabled, false);
  await f.device.disconnect();
});

for (const failAt of ['request', 'open']) {
  test(`USB ${failAt} failure retains the existing connection-error handling`, async () => {
    const f = connectFixture({failAt, enabled: false});
    if (failAt === 'open') await assert.rejects(f.device.connect(), /Failed to open serial port/);
    else assert.equal(await f.device.connect(), false);
    assert.equal(f.device.port, null);
    assert.equal(f.sent.length, 0);
    assert.equal(f.waits.length, 0);
    assert.equal(f.device.fm_buf_enabled, false);
  });
}

test('successful USB upload preserves the wire bytes and existing waits', async () => {
  const f = usbFixture();
  await f.device.sendFile('idecode', new Uint8Array([0, 10, 255]), false);
  // Golden trace of the existing USB upload, including its original CR/LF framing.
  assert.deepEqual(f.sent, [...handshake,
    '\r\n\r\r\n', '\r\x04', 'import os\r', 'from ubinascii import a2b_base64\r\n',
    'f = open("idecode", "wb")\r\r\n', '\r\x04',
    'f.write(a2b_base64("AAr/"))\r\r\n', '\r\x04', 'f.close()\r\r\n', '\r\x04', '\r\x02'
  ]);
  assert.deepEqual(f.waits, [100, 20, 20, 20, 50]);
  assert.equal(f.device.inRawMode, false);
});

for (const [name, reply, stale] of [
  ['silent device', '', ''],
  ['unrelated boot output', 'ESP-ROM booting\r\n', ''],
  ['stale raw REPL banner', '', 'raw REPL; CTRL-B to exit\r\n>']
]) {
  test(`${name}: stop before any file commands or data`, async () => {
    const f = usbFixture(reply);
    f.device.rawResponseBuffer = stale;
    await assert.rejects(f.device.sendFile('backup.blk.gz', 'project-data'),
      error => error.code === 'USB_REPL_NOT_CONFIRMED');
    assert.deepEqual(f.sent, handshake);
    assert.equal(f.device.inRawMode, false);
    assert.equal(f.device.rawResponseBuffer, '');
    assert.equal(f.bar.style.opacity, 0);
    assert.equal(f.bar.style.width, '0%');
    assert.deepEqual(f.waits.slice(0, 4), [100, 20, 20, 20]);
    assert.equal(f.waits.slice(4).reduce((a, b) => a + b, 0), 2000);
  });
}

test('a fresh handshake can succeed after an earlier failure', async () => {
  const f = usbFixture('');
  await assert.rejects(f.device.enterRawREPL(), {code: 'USB_REPL_NOT_CONFIRMED'});
  const originalWrite = f.device.writer.write;
  f.device.writer.write = async bytes => {
    await originalWrite(bytes);
    if (new TextDecoder().decode(bytes) === '\r\x01') f.device.rawResponseBuffer = 'raw REPL; CTRL-B to exit\r\n>';
  };
  await f.device.enterRawREPL();
  assert.deepEqual(f.sent, [...handshake, ...handshake]);
  assert.equal(f.device.inRawMode, true);
});

test('a fragmented and delayed banner is accepted within the existing timeout', async () => {
  const f = usbFixture('raw ');
  const originalTimer = f.context.setTimeout;
  let polls = 0;
  f.context.setTimeout = (callback, ms) => originalTimer(() => {
    if (f.device.inRawMode && ms === 100 && ++polls === 3) {
      f.device.rawResponseBuffer += 'REPL; CTRL-B to exit\r\n>';
    }
    callback();
  }, ms);
  await f.device.enterRawREPL();
  assert.deepEqual(f.sent, handshake);
  assert.deepEqual(f.waits, [100, 20, 20, 20, 100, 100, 100]);
});

test('later transfer timeout keeps its original error identity', async () => {
  const f = usbFixture();
  const timeout = new Error('transfer timeout');
  f.device.execRawCommand = async () => { throw timeout; };
  await assert.rejects(f.device.sendFile('idecode', 'code'), error => error === timeout && !error.code);
  assert.equal(f.bar.style.opacity, 0);
});

test('passive USB connection keeps a running program and accepts data without a REPL prompt',async()=>{
  const f=connectFixture({reply:''});
  assert.equal(await f.device.connect({passive:true}),true);
  assert.deepEqual(f.sent,[]);
  f.emit('running program\r\n');await Promise.resolve();await Promise.resolve();
  assert.ok(f.device.fmPeek().includes('running program'));
  await f.device.disconnect();
});

function pageFixture({link = 'usb', error, stage = 'upload', confirm = false, install = false, language = 'cs'} = {}) {
  const dialogs = [], legacyDialogs = [], events = [];
  let installs = 0;
  const locale = JSON.parse(fs.readFileSync(path.join(appRoot, `i18n/${language}.json`), 'utf8'));
  const device = {mute_terminal: false, async sendData() {}, async sendFile() { throw error; }};
  const context = vm.createContext({
    getActiveLink: () => link, isEditorConnected: () => true, mp: () => device,
    t: key => key.split('.').reduce((value, part) => value?.[part], locale) || key,
    Swal: {fire: options => { dialogs.push(options); return Promise.resolve({isConfirmed: confirm, isDenied: install}); }},
    openInstall: async () => { installs++; },
    show_modal_message: (...args) => legacyDialogs.push(args),
    telemetryRunProperties: () => ({target: 'device', transport: link === 'usb' ? 'serial' : link}),
    window: {ESPIDE_TELEMETRY: {track: (name, properties) => events.push({name, ...properties}),
      markRunSuccess: () => assert.fail('failed upload must not report success')}},
    runCodeBusy: false, runCodeDebounceUntil: 0, usbConnectRequestedFromRun: false,
    projectMode: 'blocks', demoWorkspace: {},
    Blockly: {Python: {workspaceToCode: () => 'print(1)'}},
    document: {getElementById: () => ({checked: false})}, term: {scrollToBottom() {}},
    delay: async () => {}, delete_non_ascii: value => value, rewriteUtimeToBletime: value => value,
    uploadAutomaticBlocklyBackup: async () => { if (stage === 'backup') throw error; },
    uploadDisplayDesignerRunAssets: async () => {}, uploadDashboardRunAssets: async () => false,
    shouldInitRunCodeUpload: () => true,
    markRunCodeUploadInitialized: () => assert.fail('failed upload must not mark initialization'),
    normalizeBleErrorMessage: value => value.message
  });
  const helper = html.slice(html.indexOf('    function classifyTelemetryRunError('),
    html.indexOf('    // Offer existing connection actions;'));
  const run = html.slice(html.indexOf('    async function runCode()'),
    html.indexOf('    // Stop running code on the device.'));
  vm.runInContext(helper + run, context);
  return {context, device, dialogs, legacyDialogs, events, get installs() { return installs; }};
}

for (const link of ['usb', 'ble']) {
 for (const stage of ['backup', 'upload']) {
  test(`Run handles unconfirmed ${link} REPL during ${stage} once and releases busy/mute state`, async () => {
    const error = Object.assign(new Error('raw REPL not confirmed'), {code: link === 'usb' ? 'USB_REPL_NOT_CONFIRMED' : 'BLE_REPL_NOT_CONFIRMED'});
    const f = pageFixture({link, error, stage});
    await f.context.runCode();
    assert.equal(f.dialogs.length, 1);
    assert.equal(f.legacyDialogs.length, 0);
    assert.equal(f.installs, 0);
    assert.equal(f.device.mute_terminal, false);
    assert.equal(f.context.runCodeBusy, false);
    assert.deepEqual(f.events.filter(e => e.name.startsWith('run_')).map(e => [e.name, e.stage, e.error_category]), [
      ['run_attempt', undefined, undefined], ['run_error', 'repl', 'connection_error']
    ]);
    assert.equal(f.dialogs[0].focusCancel, true);
  });
 }
}

for (const stage of ['backup', 'upload']) {
  test(`later ${stage} timeout retains the existing transfer-error dialog`, async () => {
    const f = pageFixture({error: new Error('transfer timeout'), stage});
    await f.context.runCode();
    assert.equal(f.dialogs.length, 0);
    assert.equal(f.legacyDialogs.length, 1);
    assert.equal(f.events.at(-1).error_category, 'timeout');
    assert.equal(f.events.at(-1).stage, stage === 'backup' ? 'backup' : 'upload');
  });
}

test('only an explicit installer choice opens the existing installer', async () => {
  const error = Object.assign(new Error('not confirmed'), {code: 'USB_REPL_NOT_CONFIRMED'});
  const f = pageFixture({install: true});
  assert.equal(f.context.showReplDiagnostic(error), true);
  await Promise.resolve();
  assert.equal(f.installs, 1);
});

for (const link of ['ble', 'ws', 'simulator', 'none']) {
  test(`USB diagnostic does not intercept ${link}`, () => {
    const f = pageFixture({link});
    assert.equal(f.context.showReplDiagnostic({code: 'USB_REPL_NOT_CONFIRMED'}), false);
    assert.equal(f.dialogs.length, 0);
  });
}

test('recovery dialog uses translated text and the existing compact style in all UI languages', () => {
  for (const language of ['cs', 'en', 'de']) {
    const f = pageFixture({language});
    f.context.showReplDiagnostic({code: 'USB_REPL_NOT_CONFIRMED'});
    const options = f.dialogs[0];
    assert.equal(options.customClass.popup, 'run-connect-popup repl-diagnostic-popup');
    assert.ok(options.title && options.text && !options.title.startsWith('dialogs.'));
    assert.match(options.text, /RESET/);
    assert.match(options.text, /MicroPython/);
    assert.equal(options.icon, 'warning');
    assert.equal(options.showDenyButton, true);
    assert.ok(options.confirmButtonText && !options.confirmButtonText.startsWith('dialogs.'));
    assert.ok(options.denyButtonText && !options.denyButtonText.startsWith('dialogs.'));
  }
});

for (const link of ['usb', 'ble']) {
  test(`${link} reselection releases the old device before the normal picker, outside the connection lock`, async () => {
    const f = pageFixture({link});
    const c = f.context;
    const calls = [];
    c.STATE = {DISCONNECTED: 0, CONNECTED: 1};
    c.activeLink = link;
    c.bleUserDisconnecting = false;
    c.console = {warn() {}};
    c.mpSerial = {port: {}, async disconnect() { calls.push('usb.disconnect'); this.port = null; }};
    c.mpBLE = {async disconnect() {
      assert.equal(c.bleUserDisconnecting, true);
      calls.push('ble.disconnect');
    }};
    c.updateButton = state => { assert.equal(state, c.STATE.DISCONNECTED); calls.push('usb.disconnected'); };
    c.bleUpdateButton = state => { assert.equal(state, c.STATE.DISCONNECTED); calls.push('ble.disconnected'); };
    c.getFallbackLink = () => 'none';
    c.resetRunCodeUploadInit = () => calls.push('upload.reset');
    c.Swal.close = () => calls.push('dialog.close');
    vm.runInContext(html.slice(html.indexOf('    let __connectLock = Promise.resolve();'),
      html.indexOf('    // Ensure only one transport is connected at a time.')), c);
    let pickerFinished;
    const picker = new Promise(resolve => { pickerFinished = resolve; });
    const button = name => ({disabled: false, click() {
      assert.equal(name, link);
      // Simulate the normal button's acquisition of the same lock.
      c.withConnectLock(() => {
        assert.equal(c.activeLink, 'none');
        assert.equal(c.bleUserDisconnecting, false);
        calls.push(name + '.picker'); pickerFinished();
      });
    }});
    c.connectButton = button('usb');
    c.bleConnectButton = button('ble');
    c.showReplDiagnostic({code: link === 'usb' ? 'USB_REPL_NOT_CONFIRMED' : 'BLE_REPL_NOT_CONFIRMED'});
    assert.equal(await f.dialogs[0].preConfirm(), false);
    await picker;
    assert.deepEqual(calls, ['dialog.close', link + '.disconnect', link + '.disconnected', 'upload.reset', link + '.picker']);
    assert.equal(f.installs, 0);
  });
}

test('reselection after USB connect timeout opens the picker without a second disconnect', async () => {
  const f = pageFixture({link: 'none'});
  const c = f.context;
  const calls = [];
  c.STATE = {DISCONNECTED: 0};
  c.mpSerial = {port: null, disconnect: () => assert.fail('already released')};
  c.connectButton = {disabled: false, click: () => calls.push('picker')};
  c.withConnectLock = async fn => fn();
  c.updateButton = () => {};
  c.getFallbackLink = () => 'none';
  c.resetRunCodeUploadInit = () => {};
  c.Swal.close = () => {};
  c.showReplDiagnostic({code: 'USB_REPL_NOT_CONFIRMED'}, 'usb');
  await f.dialogs[0].preConfirm();
  assert.deepEqual(calls, ['picker']);
});

test('closing recovery never opens the installer or a picker', async () => {
  const f = pageFixture();
  f.context.connectButton = {click: () => assert.fail('unexpected picker')};
  f.context.showReplDiagnostic({code: 'USB_REPL_NOT_CONFIRMED'});
  await Promise.resolve();
  assert.equal(f.installs, 0);
});

for (const reply of ['raw REPL; CTRL-B to exit\r\n>', '']) {
  test(`BLE raw REPL ${reply ? 'success' : 'failure'} preserves the existing wire sequence and waits`, async () => {
    const f = usbFixture();
    const source = fs.readFileSync(path.join(sourceDir, 'repl_web_bluetooth_serial.js'), 'utf8');
    vm.runInContext(source + '\nthis.BleDriver = MicroPythonBLE;', f.context);
    const ble = Object.create(f.context.BleDriver.prototype);
    ble.rawResponseBuffer = 'stale raw REPL';
    ble.terminal = {writeln() {}};
    ble.sendData = async data => {
      f.sent.push(data);
      if (data === '\r\x01') ble.rawResponseBuffer += reply;
    };
    if (reply) await ble.enterRawREPL();
    else await assert.rejects(ble.enterRawREPL(), {code: 'BLE_REPL_NOT_CONFIRMED'});
    assert.deepEqual(f.sent, handshake);
    assert.deepEqual(f.waits.slice(0, 4), [100, 40, 40, 40]);
    assert.equal(f.waits.slice(4).reduce((a, b) => a + b, 0), reply ? 0 : 2000);
  });
}

test('an ordinary BLE transfer timeout keeps its original dialog', async () => {
  const f = pageFixture({link: 'ble', error: new Error('transfer timeout')});
  await f.context.runCode();
  assert.equal(f.dialogs.length, 0);
  assert.equal(f.legacyDialogs.length, 1);
  assert.equal(f.events.at(-1).error_category, 'timeout');
});

for (const entry of ['button', 'device event']) {
  for (const confirmed of [true, false]) {
    test(`USB ${entry}: ${confirmed ? 'confirmed REPL connects' : 'unconfirmed REPL opens recovery without reporting success'}`, async () => {
      const f = pageFixture({link: 'none'});
      const context = f.context;
      let click, deviceEvent, resetCount = 0, quickClosed = 0;
      context.STATE = {DISCONNECTED: 0, DISCONNECTED_HOVER: 1, ERROR: 2, ERROR_HOVER: 3, CONNECTED: 4, CONNECTED_HOVER: 5};
      context.currentState = context.STATE.DISCONNECTED;
      context.activeLink = 'none';
      context.console = {error() {}, log() {}};
      context.mpSerial = {port: null, async connect() {
        if (!confirmed) throw Object.assign(new Error('REPL'), {code: 'USB_REPL_NOT_CONFIRMED'});
        this.port = {};
      }};
      context.connectButton = {addEventListener: (name, handler) => { click = handler; }};
      context.navigator = {serial: {addEventListener: (name, handler) => { deviceEvent = handler; }}};
      context.document = {getElementById: () => null};
      context.withConnectLock = handler => handler();
      context.ensureExclusive = async () => {};
      context.updateButton = state => { context.currentState = state; };
      context.resetRunCodeUploadInit = () => { resetCount++; };
      context.closeQuick = () => { quickClosed++; };
      context.term = {writeln() {}};
      if (entry === 'button') {
        vm.runInContext(html.slice(html.indexOf('            // Handle USB connect/disconnect click.'),
          html.indexOf('            // Handle USB disconnect from the browser.')), context);
        await click();
      } else {
        // The first dialog asks whether to connect a newly detected device.
        const recovery = context.Swal.fire;
        context.Swal.fire = options => options.icon === 'warning' ? recovery(options) : Promise.resolve({isConfirmed: true});
        vm.runInContext(html.slice(html.indexOf('              navigator.serial.addEventListener("connect",'),
          html.indexOf('\n            updateButton(STATE.DISCONNECTED);', html.indexOf('              navigator.serial.addEventListener("connect",'))), context);
        deviceEvent();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      }
      assert.equal(context.currentState, confirmed ? context.STATE.CONNECTED : context.STATE.ERROR);
      assert.equal(context.activeLink, confirmed ? 'usb' : 'none');
      assert.equal(f.dialogs.length, confirmed ? 0 : 1);
      assert.equal(f.events.filter(event => event.name === 'device_connect_success').length, confirmed ? 1 : 0);
      assert.equal(resetCount, confirmed ? 1 : 0);
      assert.equal(quickClosed, confirmed ? 1 : 0);
    });
  }
}

test('USB command writes keep legacy handling but strict Run writes propagate the original error', async () => {
  const f = usbFixture();
  await f.device.sendCommand('run_code()', {throwOnError: true});
  assert.deepEqual(f.sent, ['run_code()\r\n']);
  const error = new Error('serial write failed');
  f.device.writer.write = async () => { throw error; };
  await f.device.sendCommand('legacy');
  await assert.rejects(f.device.sendCommand('run_code()', {throwOnError: true}), e => e === error);
  f.device.writer = null;
  await assert.rejects(f.device.sendCommand('run_code()', {throwOnError: true}), /not connected/i);
});

test('Run upload error keeps its initial serial/project context after disconnect and editor changes', async () => {
  const error = new Error('serial disconnected');
  const f = pageFixture({error});
  let contextReads = 0;
  const initial = {target: 'device', transport: 'serial', editor_mode: 'blockly', project_type: 'example', example_id: 'blink'};
  f.context.telemetryRunProperties = () => { contextReads++; return {...initial}; };
  f.device.sendFile = async () => {
    f.context.getActiveLink = () => 'none';
    initial.transport = 'none'; initial.editor_mode = 'python'; initial.example_id = '';
    throw error;
  };
  await f.context.runCode();
  const events = f.events.filter(e => e.name.startsWith('run_'));
  assert.equal(contextReads, 1);
  assert.deepEqual(events.map(e => [e.name, e.transport, e.editor_mode, e.example_id]), [
    ['run_attempt', 'serial', 'blockly', 'blink'], ['run_error', 'serial', 'blockly', 'blink'],
  ]);
});

for (const stage of ['prepare', 'assets', 'start', 'success']) {
  test(`Run ${stage} produces one result and releases busy/mute state`, async () => {
    const f = pageFixture();
    f.context.window.ESPIDE_TELEMETRY.markRunSuccess = properties => f.events.push({name: 'run_success', ...properties});
    f.context.markRunCodeUploadInitialized = () => {};
    f.device.sendFile = async () => {};
    f.device.sendCommand = async (command, options) => {
      assert.equal(command, 'run_code()'); assert.equal(options.throwOnError, true);
      if (stage === 'start') throw new Error('serial write failed');
    };
    if (stage === 'prepare') f.context.window.ESPIDE_DISPLAY_PREVIEW_REPL = {
      isActive: () => true, stop: async () => { throw new Error('preview stop failed'); },
    };
    if (stage === 'assets') f.context.uploadDisplayDesignerRunAssets = async () => { throw new Error('asset upload failed'); };
    await f.context.runCode();
    assert.deepEqual(f.events.map(e => e.name), ['run_attempt', stage === 'success' ? 'run_success' : 'run_error']);
    if (stage !== 'success') assert.equal(f.events.at(-1).stage, stage);
    assert.equal(f.context.runCodeBusy, false);
    assert.equal(f.device.mute_terminal, false);
  });
}

test('an error in backup-error UI cannot produce a second run_error', async () => {
  const f = pageFixture({stage: 'backup', error: new Error('backup timeout')});
  f.context.show_modal_message = () => { throw new Error('UI failure'); };
  await assert.rejects(f.context.runCode(), /UI failure/);
  assert.equal(f.events.filter(e => e.name === 'run_error').length, 1);
  assert.equal(f.events.find(e => e.name === 'run_error').stage, 'backup');
  assert.equal(f.context.runCodeBusy, false);
});

test('USB chooser cancellation is not an error or success at the actual button handler', async () => {
  const f = pageFixture({link: 'none'}), c = f.context;
  let click;
  c.STATE = {DISCONNECTED: 0, CONNECTED: 1}; c.currentState = 0;
  c.connectButton = {addEventListener: (_, fn) => { click = fn; }};
  c.withConnectLock = fn => fn(); c.ensureExclusive = async () => {};
  c.mpSerial = {port: null, connect: async () => false};
  c.term = {writeln() {}}; c.updateButton = state => { c.currentState = state; };
  vm.runInContext(html.slice(html.indexOf('            // Handle USB connect/disconnect click.'),
    html.indexOf('            // Handle USB disconnect from the browser.')), c);
  await click();
  assert.deepEqual(f.events.map(e => e.name), ['device_connect_attempt', 'device_connect_cancel']);
  assert.equal(c.currentState, c.STATE.DISCONNECTED);
  assert.equal(f.dialogs.length, 0);
});

for (const install of [false, true]) {
  test(`desktop direct USB cancellation offers firmware and installer choice is ${install}`, async () => {
    const f = runConnectFixture(), c = f.context;
    c.window.espideEnvironment = {runtime: 'electron'};
    c.connectButton.click(); await f.connecting;
    assert.equal(f.dialogs.length, 1);
    assert.equal(f.dialogs[0].title, c.t('dialogs.usbNoPortTitle'));
    assert.equal(f.installs, 0);
    let released = false;
    await c.withConnectLock(() => { released = true; });
    assert.equal(released, true);
    f.settle[0]({isConfirmed: install});
    await Promise.resolve();
    assert.equal(f.installs, install ? 1 : 0);
    assert.equal(c.currentState, c.STATE.DISCONNECTED);
  });
}

// Exercise Run -> connection dialog -> real USB button handler, including the queued lock.
function runConnectFixture({language = 'cs', connected = false, connectError} = {}) {
  const f = pageFixture({link: 'none', language}), c = f.context;
  const settle = [];
  let click, connecting;
  c.Swal.fire = options => {
    f.dialogs.push(options);
    return new Promise(resolve => settle.push(resolve));
  };
  c.Swal.getPopup = () => null;
  c.Swal.close = () => settle[0]({isDismissed: true});
  c.STATE = {DISCONNECTED: 0, CONNECTED: 1, ERROR: 2}; c.currentState = 0;
  c.console = {error() {}};
  c.connectButton = {disabled: false, style: {},
    addEventListener: (_, fn) => { click = fn; }, click: () => { connecting = click(); }};
  c.bleConnectButton = {disabled: false, style: {}, click() {}};
  c.BOARD_CAPS = {ESP32: {ble: true}};
  c.navigator = {serial: {}, bluetooth: {}};
  c.document = {getElementById: () => ({value: 'ESP32'})};
  c.shouldHideUsbBleButtonsForApHost = () => false;
  c.ensureExclusive = async () => {};
  c.resetRunCodeUploadInit = () => {}; c.closeQuick = () => {};
  c.mpSerial = {port: null, async connect() {
    // The source flag has already been cleared; the handler must have captured it.
    assert.equal(c.usbConnectRequestedFromRun, false);
    if (connectError) throw connectError;
    this.port = connected ? {} : null;
  }};
  c.isEditorConnected = () => !!c.mpSerial.port;
  c.term = {writeln() {}}; c.updateButton = state => { c.currentState = state; };
  vm.runInContext(html.slice(html.indexOf('    let __connectLock = Promise.resolve();'),
    html.indexOf('    // Ensure only one transport is connected at a time.')), c);
  vm.runInContext(html.slice(html.indexOf('    // Offer existing connection actions;'),
    html.indexOf('    // Run the current code using the active transport.')), c);
  vm.runInContext(html.slice(html.indexOf('            // Handle USB connect/disconnect click.'),
    html.indexOf('            // Handle USB disconnect from the browser.')), c);
  return {...f, settle, get connecting() { return connecting; }, get installs() { return f.installs; }};
}

for (const language of ['cs', 'en', 'de']) {
  for (const install of [false, true]) {
    test(`Run USB cancellation offers firmware (${language}, ${install ? 'install' : 'cancel'}) without holding the lock`, async () => {
      const f = runConnectFixture({language}), c = f.context;
      await c.runCode();
      assert.equal(f.dialogs.length, 1);
      assert.equal(f.dialogs[0].preConfirm(), false);
      assert.equal(c.usbConnectRequestedFromRun, false);
      await f.connecting;
      assert.equal(c.currentState, c.STATE.DISCONNECTED);
      assert.equal(f.dialogs.length, 2);
      const offer = f.dialogs[1];
      assert.equal(offer.icon, 'info');
      assert.equal(offer.customClass.popup, 'run-connect-popup repl-diagnostic-popup');
      assert.equal(offer.focusCancel, true);
      assert.equal(offer.allowEscapeKey, true);
      assert.equal(offer.showCancelButton, true);
      assert.match(offer.text, /MicroPython/);
      for (const text of [offer.title, offer.text, offer.confirmButtonText, offer.cancelButtonText]) {
        assert.ok(text && !text.startsWith('dialogs.') && !text.startsWith('actions.'));
      }
      // A new connection action is possible while the offer is still unresolved.
      let released = false;
      await c.withConnectLock(() => { released = true; });
      assert.equal(released, true);
      assert.equal(f.installs, 0);
      f.settle[1]({isConfirmed: install});
      await Promise.resolve();
      assert.equal(f.installs, install ? 1 : 0);
      assert.deepEqual(f.events.map(e => e.name), [
        'run_connect_prompt', 'run_connect_choice', 'device_connect_attempt', 'device_connect_cancel',
      ]);
      if (!install) {
        // A later manual cancellation must not inherit the earlier Run origin.
        c.connectButton.click(); await f.connecting;
        assert.equal(f.dialogs.length, 2);
      }
    });
  }
}

for (const [name, options] of [['success', {connected: true}], ['open error', {connectError: new Error('serial port open failed')}]]) {
  test(`Run USB ${name} does not offer firmware merely because the picker was used`, async () => {
    const f = runConnectFixture(options), c = f.context;
    await c.runCode(); f.dialogs[0].preConfirm(); await f.connecting;
    assert.equal(f.dialogs.length, 1);
    assert.equal(c.usbConnectRequestedFromRun, false);
    assert.equal(f.installs, 0);
    assert.equal(f.events.at(-1).name, options.connected ? 'device_connect_success' : 'device_connect_error');
  });
}

test('choosing Bluetooth in the Run dialog never sets the USB firmware-offer flag', async () => {
  const f = runConnectFixture(), c = f.context;
  let choices = 0;
  c.bleConnectButton.click = () => { choices++; assert.equal(c.usbConnectRequestedFromRun, false); };
  await c.runCode(); f.dialogs[0].preDeny();
  assert.equal(choices, 1);
  assert.equal(f.dialogs.length, 1);
  assert.equal(c.usbConnectRequestedFromRun, false);
});

for (const outcome of ['success', 'cancel', 'error', 'disconnect']) {
  test(`BLE ${outcome} uses distinct outcomes and disconnect does not start an attempt`, async () => {
    const f = pageFixture({link: 'none'}), c = f.context;
    let click;
    c.STATE = {DISCONNECTED: 0, CONNECTED: 1, ERROR: 2};
    c.bleState = c.STATE.DISCONNECTED; c.bleUserDisconnecting = false;
    c.navigator = {bluetooth: {}};
    c.console = {error() {}}; c.getErrorName = e => e.name; c.getErrorMessage = e => e.message;
    c.bleConnectButton = {addEventListener: (_, fn) => { click = fn; }};
    c.bleUpdateButton = state => { c.bleState = state; };
    c.withConnectLock = fn => fn(); c.ensureExclusive = async () => {};
    c.getFallbackLink = () => 'none'; c.resetRunCodeUploadInit = () => {}; c.closeQuick = () => {};
    c.mpBLE = null;
    c.MicroPythonBLE = class {
      async connect() {
        if (outcome === 'cancel') throw Object.assign(new Error('User cancelled'), {name: 'NotFoundError'});
        if (outcome === 'error') throw new Error('Bluetooth disconnected');
      }
      async disconnect() {}
    };
    if (outcome === 'disconnect') c.mpBLE = new c.MicroPythonBLE();
    vm.runInContext(html.slice(html.indexOf('            // BLE toggle logic and connection handling.'),
      html.indexOf('            // Unsupported browser message.')), c);
    if (outcome === 'disconnect') c.bleState = c.STATE.CONNECTED;
    await click();
    assert.deepEqual(f.events.map(e => e.name), outcome === 'disconnect' ? [] :
      ['device_connect_attempt', 'device_connect_' + outcome]);
  });
}

for (const outcome of ['success', 'error', 'already_connected']) {
  test(`WebREPL ${outcome} produces one outcome without exposing connection settings`, async () => {
    const f = pageFixture({link: 'none'}), c = f.context;
    c.STATE = {DISCONNECTED: 0, CONNECTED: 1};
    c.wsState = outcome === 'already_connected' ? 1 : 0;
    c.withConnectLock = fn => fn(); c.ensureExclusive = async () => {};
    c.persistWebReplSettings = () => {}; c.attachWebReplInstance = () => {};
    c.wsUpdateState = state => { c.wsState = state; };
    c.resetRunCodeUploadInit = () => {}; c.closeQuickSafe = () => {}; c.getFallbackLink = () => 'none';
    c.getErrorMessage = e => e.message;
    c.mpWS = {async connect() { if (outcome === 'error') throw new Error('WebSocket failed: private-host'); }};
    vm.runInContext(html.slice(html.indexOf('    async function connectWebReplWithConfig('),
      html.indexOf('    let webReplAutoConnectTried')), c);
    assert.equal(await c.connectWebReplWithConfig({url: 'ws://private-host', password: 'private-password'}), outcome !== 'error');
    assert.deepEqual(f.events.map(e => e.name), outcome === 'already_connected' ? [] :
      ['device_connect_attempt', 'device_connect_' + outcome]);
    assert.doesNotMatch(JSON.stringify(f.events), /private-host|private-password/);
  });
}

for (const choice of ['other_device', 'install', 'close']) {
  test(`REPL diagnostic choice ${choice} is tracked once`, async () => {
    const f = pageFixture({link: 'usb', install: choice === 'install'});
    // Delay settlement like the real SweetAlert, so preConfirm runs before its promise resolves.
    let resolve;
    f.context.Swal.fire = options => { f.dialogs.push(options); return new Promise(done => { resolve = done; }); };
    f.context.Swal.close = () => resolve({isDismissed: true});
    f.context.chooseAnotherReplDevice = async () => {};
    f.context.showReplDiagnostic({code: 'USB_REPL_NOT_CONFIRMED'});
    if (choice === 'other_device') await f.dialogs[0].preConfirm();
    else resolve({isDenied: choice === 'install'});
    await Promise.resolve();
    assert.deepEqual(f.events.map(e => [e.name, e.choice]), [
      ['repl_diagnostic_shown', undefined], ['repl_diagnostic_choice', choice],
    ]);
  });
}
