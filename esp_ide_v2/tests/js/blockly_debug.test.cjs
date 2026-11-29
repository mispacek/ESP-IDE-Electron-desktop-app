'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {JSDOM} = require('../../../blockly-6.20210701.0/node_modules/jsdom');
const root = path.resolve(__dirname, '../..');

function fixture(t, xml = '<block type="text_print" id="print"><value name="TEXT"><shadow type="text"><field name="TEXT">hello</field></shadow></value></block>') {
  const dom = new JSDOM('<html></html>', {url: 'http://localhost/', runScripts: 'outside-only'});
  const w = dom.window, paints = new Map();
  w.crypto = require('node:crypto').webcrypto;
  let sequence = 0;
  w.requestAnimationFrame = fn => { paints.set(++sequence, fn); return sequence; };
  w.cancelAnimationFrame = id => paints.delete(id);
  for (const name of ['blockly_compressed.js', 'blocks_compressed.js', 'python_compressed.js', 'en.js', 'blockly_debug.js', 'blockly_debug_runtime.js', 'blockly_breakpoints.js', 'blockly_debug_panel.js']) {
    w.eval(fs.readFileSync(path.join(root, 'js', name), 'utf8'));
  }
  const B = w.Blockly, ws = new B.Workspace(), highlighted = [];
  w.__espideI18n = {t: key => key};
  B.Xml.domToWorkspace(B.Xml.textToDom('<xml>' + xml + '</xml>'), ws);
  // Drain creation events before installing the run's structural-change listener.
  B.Events.fireNow_();
  w.ESPIDE_BREAKPOINTS.attach(ws);
  ws.highlightBlock = id => highlighted.push(id);
  const debug = w.ESPIDE_BLOCKLY_DEBUG, driver = {};
  const generate = (mode, options) => {
    debug.setMode(mode);
    const code = debug.generate(ws, {...(options?.transport === 'simulator' ? {pauseSupported: true} : {}), ...options});
    debug.start(driver);
    const token = code.match(/\\x1eDBG([0-9A-F]{2}):/)?.[1];
    return {code, token, frame: id => '\x1eDBG' + token + ':' + id + '\x1f'};
  };
  t.after(() => { debug.stop(); ws.dispose(); dom.window.close(); });
  return {w, B, ws, debug, driver, generate, highlighted,
    paint() { const callbacks = [...paints.values()]; paints.clear(); callbacks.forEach(fn => fn()); }};
}

function simulatorFixture(f) {
  const source = fs.readFileSync(path.join(root, '../simulator_lite/ide-bridge.js'), 'utf8');
  const classSource = source.slice(source.indexOf('class SimulatorFrameTransport'), source.indexOf('\nlet singleton ='));
  f.w.eval('const MAX_REPL_BUFFER_CHARS=120000, MAX_FILE_MANAGER_BUFFER_CHARS=262144; const BRIDGE_SOURCE="esp-simulator-lite", PROTOCOL_VERSION=3; const rpcError=(code,message)=>Object.assign(new Error(message),{code}); const hostText=(key,fallback)=>fallback;\n' +
    classSource + '\nwindow.DebugTestSimulator = SimulatorFrameTransport;');
  const driver = Object.create(f.w.DebugTestSimulator.prototype);
  Object.assign(driver, {inRawMode: true, rawResponseBuffer: '', fm_buf_enabled: true,
    fm_in_buffer: '', mute_terminal: false, frame: {contentWindow: {}}, frameSession: 1,
    targetOrigin: 'http://localhost', _resetJoystickKeyboard() {}, _setPanelStatus() {}});
  const terminal = [], events = [];
  f.w.term = {write: text => terminal.push(text)};
  f.w.addEventListener('esp-simulator-lite-console', event => events.push(event.detail));
  return {driver, terminal, events};
}

function transportFixture(f, link) {
  const [file, name] = {
    usb:['repl_web_usb_serial.js','MicroPythonSerial'],
    ble:['repl_web_bluetooth_serial.js','MicroPythonBLE'],
    ws:['repl_web_websocket.js','MicroPythonWebREPL']
  }[link];
  f.w.TextEncoder = TextEncoder; f.w.TextDecoder = TextDecoder;
  f.w.eval(fs.readFileSync(path.join(root,'js',file),'utf8') + '\nwindow.DebugDriver=' + name + ';');
  const terminal = [], sent = [];
  const driver = new f.w.DebugDriver({write:text=>terminal.push(text),writeln:text=>terminal.push(text)});
  driver.mute_terminal = false;
  if (link === 'usb') {
    driver.port={}; driver.writer={async write(data){sent.push(new TextDecoder().decode(data));}};
  } else if (link === 'ble') {
    driver.device={gatt:{connected:true}};
    driver.tx={properties:{write:true},async writeValue(data){sent.push(new TextDecoder().decode(data));}};
  } else {
    driver.connected=true;
    driver.socket={readyState:1,send:data=>sent.push(data)};
  }
  return {driver, terminal, sent, async receive(text) {
    const bytes = new TextEncoder().encode(text);
    if (link === 'usb') {
      let index=0;
      driver.keepReading=true;
      driver.reader={async read(){
        if (index >= bytes.length) return {done:true};
        const value=bytes.slice(index,index+1); index++; return {value};
      }};
      await driver.readLoop();
    } else for (const byte of bytes) {
      const value = new f.w.Uint8Array([byte]);
      if (link === 'ble') driver._onNotify({target:{value:new f.w.DataView(value.buffer)}});
      else driver._handleMessage(value.buffer);
    }
  }};
}

test('off is unchanged; tracing is upload-only and restores all generator hooks', t => {
  const f = fixture(t), normal = f.B.Python.workspaceToCode(f.ws);
  assert.equal(f.generate('off').code, normal);
  const before = ['init', 'finish', 'injectId', 'STATEMENT_PREFIX', 'STATEMENT_SUFFIX'].map(k => f.B.Python[k]);
  const run = f.generate('trace');
  assert.match(run.code, /ticks_diff/);
  assert.match(run.code, /finally:/);
  assert.match(run.code, /espide_debug_hit\(0\)/);
  assert.deepEqual(['init', 'finish', 'injectId', 'STATEMENT_PREFIX', 'STATEMENT_SUFFIX'].map(k => f.B.Python[k]), before);
  assert.equal(f.B.Python.workspaceToCode(f.ws), normal);
  assert.equal(JSON.parse(f.w.localStorage.getItem('userSettings')).blocklyDebugMode, 'trace');
});

test('parser preserves user text across every frame split and clears on end', t => {
  const f = fixture(t), run = f.generate('trace'), marker = run.frame(0);
  for (let i = 1; i < marker.length; i++) {
    assert.equal(f.debug.filter('user>' + marker.slice(0, i), f.driver), 'user>');
    assert.equal(f.debug.filter(marker.slice(i) + 'tail', f.driver), 'tail');
    f.paint();
    assert.equal(f.highlighted.at(-1), 'print');
  }
  f.debug.filter(marker + run.frame('end'), f.driver);
  f.paint();
  assert.equal(f.highlighted.at(-1), null);
});

test('compact frames use ten bytes for a two-digit block ID and distinct consecutive run IDs', t => {
  const f = fixture(t), first = f.generate('trace'), second = f.generate('trace');
  assert.match(first.token, /^[0-9A-F]{2}$/);
  assert.notEqual(first.token, second.token);
  assert.equal(Buffer.byteLength(second.frame(17), 'utf8'), 10);
  assert.ok(!second.code.includes('ESPDBG:'));
});

test('stale frames, stop, workspace edits and foreign drivers cannot highlight', t => {
  const f = fixture(t), old = f.generate('trace'), run = f.generate('trace');
  assert.equal(f.debug.filter(old.frame(0), f.driver), '');
  f.paint();
  assert.notEqual(f.highlighted.at(-1), 'print');
  f.debug.filter(run.frame(0), {});
  f.paint();
  assert.notEqual(f.highlighted.at(-1), 'print');
  f.ws.getBlockById('print').dispose();
  f.B.Events.fireNow_();
  f.debug.filter(run.frame(0), f.driver);
  f.paint();
  assert.equal(f.highlighted.at(-1), null);
  f.debug.stop();
  assert.equal(f.debug.filter(run.frame('end') + '>>> ', f.driver), '>>> ');
  assert.equal(f.debug.filter('\x1eDBGbad\x1fordinary', f.driver), '\x1eDBGbad\x1fordinary');
});

for (const [mode, delayMs] of [['slow100', 100], ['slow250', 250], ['slow', 500], ['slow1000', 1000]]) {
test(`${mode} executes loops, branches and function returns with ${delayMs} ms per hit`, t => {
  const f = fixture(t, `
    <block type="procedures_defreturn" id="fn"><field name="NAME">value</field>
      <value name="RETURN"><shadow type="math_number"><field name="NUM">7</field></shadow></value></block>
    <block type="controls_repeat_ext" id="loop"><value name="TIMES"><shadow type="math_number"><field name="NUM">2</field></shadow></value>
      <statement name="DO"><block type="controls_if" id="if"><value name="IF0"><shadow type="logic_boolean"><field name="BOOL">TRUE</field></shadow></value>
        <statement name="DO0"><block type="text_print" id="print"><value name="TEXT"><block type="procedures_callreturn"><mutation name="value"/></block></value></block></statement>
      </block></statement></block>`);
  const {code} = f.generate(mode);
  const result = spawnSync('python', ['-c', `
import sys, types, json
sleeps = []
sys.modules['utime'] = types.SimpleNamespace(ticks_ms=lambda:0, ticks_diff=lambda a,b:a-b, sleep_ms=sleeps.append)
${code}
print('SLEEPS=' + json.dumps(sleeps))
`], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr + '\n' + code);
  assert.equal((result.stdout.match(/7\r?\n/g) || []).length, 2);
  const hits = (result.stdout.match(/\x1eDBG[0-9A-F]{2}:\d+\x1f/g) || []).length;
  const sleeps = JSON.parse(result.stdout.match(/SLEEPS=(.*)/)[1]).filter(ms => ms !== 0);
  assert.equal(sleeps.length, hits, JSON.stringify(result.stdout) + '\n' + code);
  assert.ok(sleeps.every(ms => ms === delayMs));
  assert.match(result.stdout, /:end\x1f/);
});
}

test('USB terminal filtering leaves raw response and File Manager buffers intact', async t => {
  const f = fixture(t), run = f.generate('trace'), terminal = [];
  f.w.TextDecoder = TextDecoder;
  f.w.eval(fs.readFileSync(path.join(root, 'js/repl_web_usb_serial.js'), 'utf8') + '\nwindow.DebugTestUsb = MicroPythonSerial;');
  const driver = new f.w.DebugTestUsb({write: text => terminal.push(text)});
  f.debug.start(driver);
  const incoming = 'hello' + run.frame(0) + 'world';
  let reads = 0;
  driver.keepReading = true;
  driver.mute_terminal = false;
  driver.inRawMode = true;
  driver.rawResponseBuffer = '';
  driver.reader = {async read() { return reads++ ? {done: true} : {value: new TextEncoder().encode(incoming), done: false}; }};
  await driver.readLoop();
  assert.equal(terminal.join(''), 'helloworld');
  assert.equal(driver.rawResponseBuffer, incoming);
  assert.equal(driver.fmTakeAll(), incoming);
});

test('simulator streams split frames to highlighting while preserving raw buffers', t => {
  const f = fixture(t), run = f.generate('slow100');
  const {driver, terminal, events} = simulatorFixture(f);
  f.debug.start(driver);
  const incoming = 'hello\n' + run.frame(0) + 'world\n';
  for (const character of incoming) driver._writeTerminal(character);
  f.paint();
  assert.equal(f.highlighted.at(-1), 'print');
  assert.equal(terminal.join(''), 'hello\r\nworld\r\n');
  assert.equal(events.map(event => event.text).join(''), 'hello\nworld\n');
  assert.equal(driver.rawResponseBuffer, incoming);
  assert.equal(driver.fm_in_buffer, incoming);
  driver._writeTerminal('ValueError: expected\n', 'stderr');
  assert.match(terminal.at(-1), /ValueError: expected/);
  driver._onMessage({source: driver.frame.contentWindow, origin: driver.targetOrigin,
    data: {source: 'esp-simulator-lite', session: '1', type: 'event', detail: {type: 'error'}}});
  assert.equal(f.highlighted.at(-1), null);
});

test('dashboard terminal muting preserves simulator block highlighting', t => {
  const f = fixture(t), run = f.generate('trace');
  const {driver, terminal} = simulatorFixture(f);
  f.debug.start(driver);
  driver.mute_terminal = true;
  driver._writeTerminal(run.frame(0) + '<debh>reply<end>');
  f.paint();
  assert.equal(f.highlighted.at(-1), 'print');
  assert.equal(terminal.length, 0);
  assert.ok(driver.fm_in_buffer.includes('<debh>reply<end>'));
});

test('simulator restart clears pending highlights before replacing the runtime', async t => {
  const f = fixture(t), run = f.generate('slow');
  const {driver} = simulatorFixture(f);
  f.debug.start(driver);
  driver._writeTerminal(run.frame(0));
  driver.active = true;
  driver._ensureFrame = () => {};
  driver._notifyHostConnectionChanged = () => {};
  driver._request = async command => {
    assert.equal(command, 'restart');
    f.paint();
    assert.equal(f.highlighted.at(-1), null);
  };
  await driver.restartRuntime();
});

test('generated tracing runs in the actual simulator MicroPython WASM for all debug modes', async t => {
  const f = fixture(t), {driver, terminal} = simulatorFixture(f);
  const {loadMicroPython} = await import('../../../simulator_lite/vendor/micropython.mjs');
  let raw = '';
  const mp = await loadMicroPython({
    url: require('node:url').pathToFileURL(path.join(root, '../simulator_lite/vendor/micropython.wasm')).href,
    heapsize: 512 * 1024, linebuffer: false,
    stdout: chunk => { const text = new TextDecoder().decode(new Uint8Array(chunk)); raw += text; driver._writeTerminal(text); f.paint(); },
    stderr: chunk => assert.fail(new TextDecoder().decode(new Uint8Array(chunk)))
  });
  mp.registerJsModule('simhw', {poll_interrupt: () => false, flush_stdout() {}});
  mp.FS.mkdirTree('/lib');
  mp.FS.writeFile('/lib/machine.py', fs.readFileSync(path.join(root, '../simulator_lite/runtime/machine.py')));
  mp.runPython("import sys; sys.path.insert(0, '/lib'); import machine");
  for (const mode of ['trace', 'slow100', 'slow250', 'slow', 'slow1000']) {
    raw = ''; terminal.length = 0;
    const run = f.generate(mode);
    f.debug.start(driver);
    mp.runPython(run.code);
    assert.ok(raw.includes(run.frame(0)), mode);
    assert.ok(raw.includes(run.frame('end')), mode);
    assert.equal(terminal.join(''), 'hello\r\n');
    assert.equal(f.highlighted.at(-1), null);
  }
});

test('trace mode limits transmissions on the device, without sleeping', t => {
  const f = fixture(t);
  const {code} = f.generate('trace');
  const result = spawnSync('python', ['-c', `
import sys, types
sys.modules['utime'] = types.SimpleNamespace(ticks_ms=lambda:0, ticks_diff=lambda a,b:a-b)
${code.replace("print('hello')", 'for n in range(1000):\n    espide_debug_hit(0)')}
`], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.equal((result.stdout.match(/:0\x1f/g) || []).length, 1);
  assert.match(result.stdout, /:end\x1f/);
});

test('exception emits end frame and keeps the original Python error', t => {
  const f = fixture(t);
  const {code} = f.generate('trace');
  const result = spawnSync('python', ['-c', `
import sys, types
sys.modules['utime'] = types.SimpleNamespace(ticks_ms=lambda:0, ticks_diff=lambda a,b:a-b)
${code.replace("print('hello')", "raise ValueError('expected')")}
`], {encoding: 'utf8'});
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /:end\x1f/);
  assert.match(result.stderr, /ValueError: expected/);
});

test('failed generation restores the generator and installs no live run', t => {
  const f = fixture(t), original = f.B.Python.text_print;
  const hooks = ['init', 'finish', 'injectId', 'STATEMENT_PREFIX', 'STATEMENT_SUFFIX'].map(k => f.B.Python[k]);
  f.B.Python.text_print = () => { throw new Error('expected generation failure'); };
  assert.throws(() => f.generate('trace'), /expected generation failure/);
  assert.deepEqual(['init', 'finish', 'injectId', 'STATEMENT_PREFIX', 'STATEMENT_SUFFIX'].map(k => f.B.Python[k]), hooks);
  f.B.Python.text_print = original;
  assert.match(f.generate('off').code, /print\('hello'\)/);
});

const breakpointXml = `<variables><variable id="x">counter</variable></variables>
  <block type="variables_set" id="a"><field name="VAR" id="x">counter</field><value name="VALUE"><shadow type="math_number"><field name="NUM">1</field></shadow></value>
  <next><block type="variables_set" id="b"><field name="VAR" id="x">counter</field><value name="VALUE"><shadow type="math_number"><field name="NUM">2</field></shadow></value>
  <next><block type="text_print" id="c"><value name="TEXT"><block type="variables_get"><field name="VAR" id="x">counter</field></block></value></block></next></block></next></block>`;

test('simulator breakpoints require explicitly confirmed pause support; tracing does not', t => {
  const f = fixture(t, breakpointXml);
  f.debug.setMode('trace');
  toggleBreakpoint(f, 'b');
  for (const pauseSupported of [undefined, false]) {
    assert.throws(() => f.debug.generate(f.ws, {transport: 'simulator', pauseSupported}), /debug.simulatorUnavailable/);
  }
  assert.match(f.debug.generate(f.ws, {transport: 'simulator', pauseSupported: true}), /debug_command/);
  toggleBreakpoint(f, 'b');
  assert.doesNotThrow(() => f.debug.generate(f.ws, {transport: 'simulator', pauseSupported: false}));
});

for (const [protocolVersion, frameProtocolVersion, debugPause, valid] of [
  [2, 3, true, false], [3, undefined, true, false], [3, 3, true, true], [3, 3, false, true],
]) {
  test(`simulator handshake checks worker ${protocolVersion}, frame ${frameProtocolVersion}, pause ${debugPause}`, t => {
    const f = fixture(t), {driver} = simulatorFixture(f);
    let resolved, rejected;
    Object.assign(driver, {active: true, connected: false, debugPauseSupported: false,
      _syncAppearance() {}, _notifyHostConnectionChanged() {},
      readyResolve: detail => { resolved = detail; }, readyReject: error => { rejected = error; }});
    driver._onMessage({source: driver.frame.contentWindow, origin: driver.targetOrigin, data: {
      source: 'esp-simulator-lite', session: '1', type: 'event',
      detail: {type: 'ready', protocolVersion, frameProtocolVersion, debugPause},
    }});
    assert.equal(driver.debugPauseSupported, valid && debugPause);
    assert.equal(driver.connected, valid);
    if (valid) assert.equal(resolved.protocolVersion, 3);
    else assert.equal(rejected.code, 'RUNTIME_VERSION_MISMATCH');
  });
}

for (const link of ['usb', 'ble', 'ws']) {
test(`${link} mode requests wait for matching acknowledgements and resume as trace snapshots`, async t => {
  const f = fixture(t, breakpointXml), transport = transportFixture(f, link);
  toggleBreakpoint(f, 'b');
  const {frame, token} = f.generate('trace', {transport:link});
  f.debug.start(transport.driver);
  // A finite USB fixture read closes the port; keep this multi-exchange session open.
  const receive = link === 'usb' ? async text => f.debug.filter(text, transport.driver) : transport.receive;
  await receive(frame('p:1:1:[1]'));
  const input = f.w.document.querySelector('.espide-debug-mode input');
  input.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(input.checked, false);
  assert.match(transport.sent.join(''), new RegExp('@DBG' + token + ':m:1:0\\n'));
  assert.equal(f.w.document.querySelector('.espide-debug-mode [role="status"]').textContent, 'debug.modePending');
  await receive(frame('m:0:0'));
  assert.equal(f.w.document.querySelector('.espide-debug-mode [role="status"]').textContent, 'debug.modePending');
  await receive(frame('m:1:0') + frame('r:1') + frame('1:[2]'));
  f.paint();
  assert.equal(f.w.document.querySelector('.espide-debug-mode [role="status"]').textContent, '');
  assert.equal(f.w.document.querySelector('td:last-child').textContent, '2');
  await f.debug.setBreakpointMode(true);
  assert.match(transport.sent.join(''), new RegExp('@DBG' + token + ':m:2:1\\n'));
  await receive(frame('m:1:0'));
  assert.equal(input.checked, true);
  await receive(frame('m:2:1') + frame('p:1:2:[3]'));
  assert.equal(f.w.document.querySelector('.espide-debug-actions button').disabled, false);
  f.debug.stop();
  assert.equal(input.disabled, true);
});

test(`${link} generated program switches pause to monitor, restores breakpoints and steps`, t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const {code, token} = f.generate('trace', {transport:link});
  const definitions = code.slice(0, code.lastIndexOf('\ntry:\n'));
  const script = `
import sys, types, builtins
sys.modules['utime'] = types.SimpleNamespace(ticks_ms=lambda:0, ticks_diff=lambda a,b:a-b, sleep_ms=lambda ms:None)
queue = ''
traces = 0
original_print = builtins.print
def output(*args, **kwargs):
    global queue, traces
    text = str(args[0]) if args else ''
    original_print(*args, **kwargs)
    if ':p:1:1:' in text: queue += '@DBG${token}:m:1:0\\n'
    elif ':p:1:2:' in text: queue += '@DBG${token}:2:s\\n'
    elif ':p:2:3:' in text: queue += '@DBG${token}:m:3:0\\n'
    elif ':1:[' in text:
        traces += 1
        if traces == 1: queue += '@DBG${token}:m:0:1\\n'
        if traces == 2: queue += '@DBG${token}:m:2:1\\n'
builtins.print = output
original_stdout = sys.stdout
class BinaryOutput:
    def write(self, data):
        output(data.decode('utf8'), end='')
        return len(data)
class Output:
    buffer = BinaryOutput()
    def write(self, text): return original_stdout.write(text)
    def flush(self): original_stdout.flush()
sys.stdout = Output()
class Input:
    def read(self, size):
        global queue
        result, queue = queue[:size], queue[size:]
        return result
sys.stdin = Input()
class Poll:
    def register(self, *args): pass
    def poll(self, *args): return [(0, 1)] if queue else []
sys.modules['select'] = types.SimpleNamespace(poll=Poll, POLLIN=1)
${definitions}
for counter in range(8):
    espide_debug_hit(1)
    espide_debug_hit(2)
espide_debug_end()
`;
  const result = spawnSync('python', ['-c', script], {encoding:'utf8',timeout:3000});
  assert.equal(result.status, 0, result.stderr);
  assert.equal((result.stdout.match(/:p:/g) || []).length, 3);
  assert.match(result.stdout, /:m:1:0\x1f/);
  assert.match(result.stdout, /:m:2:1\x1f/);
  assert.match(result.stdout, /:m:3:0\x1f/);
  assert.doesNotMatch(result.stdout, /:m:0:/);
  assert.match(result.stdout, /:p:2:3:\[3\]\x1f/);
  assert.equal((result.stdout.match(new RegExp('\\x1eDBG'+token+':1:\\[','g')) || []).length, 6);
});
}

test('failed mode commands restore the checkbox and show an error', async t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  f.generate('trace');
  f.driver.sendData = async () => { throw new Error('disconnected'); };
  await f.debug.setBreakpointMode(false);
  assert.equal(f.w.document.querySelector('.espide-debug-mode input').checked, true);
  assert.equal(f.w.document.querySelector('[role="status"].espide-debug-status').textContent, 'debug.sendFailed');
});

function toggleBreakpoint(f, id) {
  f.B.ContextMenuRegistry.registry.getItem('espideBreakpoint').callback({block: f.ws.getBlockById(id)});
  f.B.Events.fireNow_();
}

function toggleTracepoint(f, id) {
  f.B.ContextMenuRegistry.registry.getItem('espideTracepoint').callback({block:f.ws.getBlockById(id)});
  f.B.Events.fireNow_();
}

test('tracepoint metadata persists, is undoable and replaces a breakpoint on the same block', t => {
  const f = fixture(t), block = f.ws.getBlockById('print');
  block.data = 'addon data';
  toggleTracepoint(f, 'print');
  assert.equal(f.w.ESPIDE_BREAKPOINTS.isTracepoint(block), true);
  const xml = f.B.Xml.domToText(f.B.Xml.workspaceToDom(f.ws));
  assert.match(xml, /espide-tracepoint/);
  toggleBreakpoint(f, 'print');
  assert.equal(f.w.ESPIDE_BREAKPOINTS.has(block), true);
  assert.equal(f.w.ESPIDE_BREAKPOINTS.isTracepoint(block), false);
  f.ws.undo(false); f.B.Events.fireNow_();
  assert.equal(f.w.ESPIDE_BREAKPOINTS.isTracepoint(block), true);
  toggleTracepoint(f, 'print');
  assert.equal(block.data, 'addon data');
});

for (const transport of ['usb','ble','ws','simulator']) {
test(`${transport} trace-only program emits on every visit without pause runtime or rate limiting`, t => {
  const f = fixture(t, breakpointXml);
  toggleTracepoint(f, 'b');
  const {code, token} = f.generate('trace', {transport});
  assert.doesNotMatch(code, /select|poller|debug_command|state\[3\]|state\[2\]/);
  assert.equal(f.debug.ownsInput(), false);
  assert.equal(f.debug.hasSnapshots(), true);
  const repeated = code.replace(/  espide_debug_trace\((\d+)\)\n/, '  for sample in range(1000):\n    espide_debug_trace($1)\n');
  const result = spawnSync('python', ['-c', `
import sys, types
sys.modules['utime'] = types.SimpleNamespace(ticks_ms=lambda:0, ticks_diff=lambda a,b:a-b)
${repeated}
`], {encoding:'utf8',timeout:3000});
  assert.equal(result.status, 0, result.stderr + '\n' + code);
  assert.equal((result.stdout.match(new RegExp('\\x1eDBG'+token+':1:\\[1\\]\\x1f', 'g')) || []).length, 1000);
});
}

test('compact trace frames render the latest snapshot only and retain changes against the displayed values', t => {
  const f = fixture(t, breakpointXml);
  toggleTracepoint(f, 'b');
  const {frame} = f.generate('trace');
  const panel = f.w.document.querySelector('.espide-debug-panel');
  for (let value=0; value<1000; value++) f.debug.filter(frame('1:[' + value + ']'), f.driver);
  assert.equal(panel.querySelectorAll('td').length, 0);
  f.paint();
  assert.equal(panel.querySelector('td:last-child').textContent, '999');
  assert.equal(panel.querySelector('.espide-debug-value-changed'), null);
  f.debug.filter(frame('1:[1000]'), f.driver); f.paint();
  assert.equal(panel.querySelector('.espide-debug-value-changed').title, 'debug.previousValue 999');
  assert.ok(panel.querySelector('.espide-debug-actions button').disabled);
  f.debug.filter(frame('1:[1001]') + frame('end'), f.driver);
  assert.equal(panel.dataset.state, 'stopped');
  assert.equal(panel.querySelector('td:last-child').textContent, '1001');
});

test('trace parser resynchronizes after a partial frame and rejects bad arrays and stale sessions', t => {
  const f = fixture(t, breakpointXml);
  toggleTracepoint(f, 'b');
  const first = f.generate('trace'), next = f.generate('trace');
  const output = f.debug.filter(first.frame('1:[7]') + next.frame('1:[1,2]') + next.frame('1:[{}]') +
    next.frame('1:[NaN]') + next.frame('1:[999]').slice(0,-2) + next.frame('1:[8]') + 'user output', f.driver);
  assert.equal(output, 'user output');
  f.paint();
  assert.equal(f.w.document.querySelector('td:last-child').textContent, '8');
});

for (const link of ['usb','ble','ws']) {
test(`${link} actual driver sends step commands and decodes tracepoint values split across UTF-8 bytes`, async t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const run = f.generate('trace', {transport:link});
  const transport = transportFixture(f,link);
  f.debug.start(transport.driver);
  f.debug.filter(run.frame('p:1:1:[1]'),transport.driver);
  await f.debug.command('s');
  assert.equal(transport.sent.join(''), '@DBG'+run.token+':1:s\n');
  f.debug.stop(); toggleBreakpoint(f, 'b'); toggleTracepoint(f, 'b');
  const trace=f.generate('trace',{transport:link});
  f.debug.start(transport.driver);
  const incoming='výpis ' + trace.frame('1:["řádek"]') + ' konec';
  await transport.receive(incoming);
  f.paint();
  assert.equal(transport.terminal.join(''), 'výpis  konec');
  assert.equal(f.w.document.querySelector('td:last-child').textContent,'řádek');
  assert.equal(transport.driver.fmTakeAll(), incoming);
});
}

for (const pause of [false,true]) {
test(`compact ${pause ? 'breakpoint' : 'trace'} emitter sends ten numbers in exactly ${pause ? 42 : 38} bytes`, async t => {
  const f = fixture(t);
  const {loadMicroPython} = await import('../../../simulator_lite/vendor/micropython.mjs');
  let raw='';
  const mp=await loadMicroPython({url:require('node:url').pathToFileURL(path.join(root,'../simulator_lite/vendor/micropython.wasm')).href,
    heapsize:512*1024,linebuffer:false,stdout:chunk=>{raw+=new TextDecoder().decode(new Uint8Array(chunk));},
    stderr:chunk=>assert.fail(new TextDecoder().decode(new Uint8Array(chunk)))});
  const names=Array.from({length:10},(_,index)=>'v'+index);
  const emitter=f.w.ESPIDE_BLOCKLY_DEBUG_RUNTIME.trace({placeholder:'emit',token:'6B',names:JSON.stringify(names),value:'identity',pause}).join('\n');
  mp.runPython('def identity(value):\n  return value\n'+names.join(',')+' = 64,23,0,0,31,23,23,2,1,10\n'+emitter+'\nemit(75'+(pause?', 1':'')+')');
  assert.equal(raw,'\x1eDBG6B:'+(pause?'p:75:1:':'75:')+'[64,23,0,0,31,23,23,2,1,10]\x1f');
  assert.equal(Buffer.byteLength(raw),pause?42:38);
});
}

test('trace values remain bounded and valid JSON for Unicode, containers, large integers and non-finite floats', t => {
  const f=fixture(t,breakpointXml);
  toggleTracepoint(f,'b');
  const {code,token}=f.generate('trace');
  const result=spawnSync('python',['-c',`
import sys,types
sys.modules['utime']=types.SimpleNamespace(ticks_ms=lambda:0,ticks_diff=lambda a,b:a-b)
${code}
for counter in [True,None,1.5,float('inf'),float('nan'),2**100,'řádek',[1,2],{'key':[1,2]},'\\x01'*1000]:
    espide_debug_trace(1)
`],{encoding:'utf8',timeout:3000});
  assert.equal(result.status,0,result.stderr);
  const values=[...result.stdout.matchAll(new RegExp('\\x1eDBG'+token+':1:(\\[[^\\x1f]*\\])\\x1f','g'))].map(m=>JSON.parse(m[1])[0]);
  assert.deepEqual(values.slice(1,4),[true,null,1.5]);
  assert.equal(values[4],'inf'); assert.equal(values[5],'nan');
  assert.equal(values[6],String(2n**100n));
  assert.equal(values[7],"'řádek'");
  assert.ok(values.slice(8).every(value=>typeof value==='string'&&value.length<=163));
});

test('large trace snapshots use the variable count to size the bounded decoder', t => {
  const f=fixture(t);
  for(let index=0;index<50;index++)f.ws.createVariable('value'+index);
  f.B.Events.fireNow_(); toggleTracepoint(f,'print');
  const {frame}=f.generate('trace');
  const packet=frame('0:'+JSON.stringify(Array(50).fill('x'.repeat(160))));
  assert.ok(packet.length>2048);
  for(let offset=0;offset<packet.length;offset+=20)f.debug.filter(packet.slice(offset,offset+20),f.driver);
  f.paint();
  assert.equal(f.w.document.querySelectorAll('.espide-debug-values tr').length,50);
});

test('debug commands cannot enter an active file transfer or raw REPL', async t => {
  const f=fixture(t,breakpointXml);toggleBreakpoint(f,'b');
  const {frame}=f.generate('trace'); let sends=0;
  f.driver.sendData=async()=>{sends++;};
  f.debug.filter(frame('p:1:1:[1]'),f.driver);
  for(const field of ['_ft_active','_ft_sending','inRawMode','mute_terminal']){
    f.driver[field]=true; await f.debug.command('c'); f.driver[field]=false;
  }
  assert.equal(sends,0);
  assert.match(f.w.document.querySelector('.espide-debug-status').textContent,/sendFailed/);
});

test('programs without breakpoints keep the small helper, including after removing the last breakpoint', t => {
  const f = fixture(t, breakpointXml);
  const plain = f.generate('trace').code;
  function compact(code) {
    assert.match(code, /def espide_debug_hit\(block, state=\[None\]\):/);
    assert.doesNotMatch(code, /def preview|import json|import simhw|import sys, select|namespace = globals|state\[3\]|while True/);
  }
  compact(plain);
  assert.equal(f.debug.ownsInput(), false);
  f.debug.stop(); toggleBreakpoint(f, 'b');
  const full = f.generate('trace').code;
  assert.match(full, /def espide_debug_value/);
  f.debug.stop(); toggleBreakpoint(f, 'b');
  const removed = f.generate('trace').code;
  compact(removed);
  assert.equal(removed.length, plain.length);
  t.diagnostic(`same program: no breakpoints ${Buffer.byteLength(plain)} B; one USB breakpoint ${Buffer.byteLength(full)} B`);
});

test('breakpoints without variables omit value formatting and send an immediately ready empty snapshot', t => {
  const f=fixture(t); toggleBreakpoint(f,'print');
  const {code,frame,token}=f.generate('trace');
  assert.doesNotMatch(code,/def espide_debug_value|def espide_debug_write|import json|from math|namespace = globals|espide_debug_names/);
  assert.match(code,/\[\]/);
  f.debug.filter(frame('p:0:1:[]'),f.driver);
  assert.equal(f.w.document.querySelectorAll('tr').length,0);
  assert.equal(f.w.document.querySelector('.espide-debug-actions button').disabled,false);
  const result=spawnSync('python',['-c',`
import sys,types,io
sys.modules['utime']=types.SimpleNamespace(ticks_ms=lambda:0,ticks_diff=lambda a,b:a-b,sleep_ms=lambda ms:None)
class Poll:
    def register(self,*args): pass
    def poll(self,*args): return [(0,1)] if sys._getframe(1).f_locals.get('seq') is not None else []
sys.modules['select']=types.SimpleNamespace(poll=Poll,POLLIN=1)
sys.stdin=io.StringIO('@DBG${token}:1:c\\n')
${code}
`],{encoding:'utf8',timeout:3000});
  assert.equal(result.status,0,result.stderr);
  assert.ok(result.stdout.includes(frame('p:0:1:[]')));
});

test('a breakpoint inside a disabled parent does not inject the pause runtime or require its transport', t => {
  const f = fixture(t, '<block type="controls_if" id="disabled" disabled="true"><statement name="DO0"><block type="text_print" id="unused"/></statement></block>');
  toggleBreakpoint(f, 'unused');
  f.debug.setMode('trace');
  const code = f.debug.generate(f.ws, {transport:'ble'});
  assert.doesNotMatch(code, /def preview|import json|poller|state\[3\]/);
  f.debug.start(f.driver);
  assert.equal(f.debug.ownsInput(), false);
});

test('breakpoints preserve existing block data, serialize in XML and support undo/redo', t => {
  const f = fixture(t), block = f.ws.getBlockById('print');
  block.data = 'user addon payload';
  toggleBreakpoint(f, 'print');
  assert.equal(f.w.ESPIDE_BREAKPOINTS.has(block), true);
  const xml = f.B.Xml.domToText(f.B.Xml.workspaceToDom(f.ws));
  assert.match(xml, /espide-breakpoint/);
  f.ws.undo(false); f.B.Events.fireNow_();
  assert.equal(block.data, 'user addon payload');
  f.ws.undo(true); f.B.Events.fireNow_();
  assert.equal(f.w.ESPIDE_BREAKPOINTS.has(block), true);
  const copy = new f.B.Workspace();
  f.B.Xml.domToWorkspace(f.B.Xml.textToDom(xml), copy);
  assert.equal(f.w.ESPIDE_BREAKPOINTS.has(copy.getBlockById('print')), true);
  copy.dispose();
});

for (const transport of ['usb', 'ble', 'ws']) {
test(`${transport} breakpoints pause before execution, snapshot globals, step and continue`, t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const {code, token} = f.generate('trace', {transport});
  const result = spawnSync('python', ['-c', `
import sys, types
sys.modules['utime'] = types.SimpleNamespace(ticks_ms=lambda:0, ticks_diff=lambda a,b:a-b, sleep_ms=lambda ms:None)
class Poll:
    def register(self, *args): pass
    def unregister(self, *args): pass
    def poll(self, *args): return [(0, 1)] if sys._getframe(1).f_locals.get('seq') is not None else []
sys.modules['select'] = types.SimpleNamespace(poll=Poll, POLLIN=1)
${code}
`], {encoding: 'utf8', input: '@DBG' + token + ':1:s\n@DBG' + token + ':2:c\n', timeout: 3000});
  assert.equal(result.status, 0, result.stderr + '\n' + code);
  assert.match(result.stdout, /:p:1:1:\[1\]\x1f/);
  assert.match(result.stdout, /:p:2:2:\[2\]\x1f/);
  assert.equal((result.stdout.match(/:p:/g) || []).length, 2);
  assert.match(result.stdout, /:r:1\x1f/);
  assert.match(result.stdout, /:r:2\x1f/);
  assert.match(result.stdout, /2\r?\n/);
  assert.match(result.stdout, /:end\x1f/);
  assert.equal(f.B.ContextMenuRegistry.registry.getItem('espideBreakpoint').preconditionFn({block:f.ws.getBlockById('b')}), 'disabled');
});
}

test('pause panel enables commands only after a complete snapshot and matching pause sequence', async t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const {frame} = f.generate('trace');
  const sent = [];
  f.driver.sendData = async data => sent.push(data);
  const panel = f.w.document.querySelector('.espide-debug-panel');
  assert.ok(panel && !panel.hidden);
  const snapshot=frame('p:0:3:["<script>untrusted</script>"]');
  f.debug.filter(snapshot.slice(0,-1), f.driver);
  const buttons = panel.querySelectorAll('.espide-debug-actions button');
  assert.ok(buttons[0].disabled);
  f.debug.filter(snapshot.slice(-1), f.driver);
  assert.equal(buttons[0].disabled, false);
  assert.equal(panel.querySelector('script'), null);
  assert.match(panel.textContent, /<script>untrusted<\/script>/);
  await f.debug.command('s'); await f.debug.command('c');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^@DBG[0-9A-F]{2}:3:s\n$/);
  f.debug.filter(frame('r:2'), f.driver);
  assert.ok(buttons[0].disabled);
  f.debug.filter(frame('r:3'), f.driver);
  assert.match(panel.textContent, /debug.running/);
  f.debug.filter(frame('end'), f.driver);
  assert.equal(panel.hidden, false);
  assert.equal(panel.dataset.state, 'stopped');
  assert.ok(buttons[0].disabled);
  panel.querySelector('button[aria-label="debug.close"]').click();
  assert.equal(panel.hidden, true);
});

test('compact breakpoint snapshots commit atomically across every transport split', t => {
  const f=fixture(t,breakpointXml); toggleBreakpoint(f,'b');
  for(let split=0;split<45;split++){
    const {frame}=f.generate('trace');
    const packet=frame('p:1:1:["řádek: [1] <script>"]');
    if(split>=packet.length)break;
    f.debug.filter(packet.slice(0,split),f.driver);
    assert.equal(f.w.document.querySelector('.espide-debug-actions button').disabled,true);
    f.debug.filter(packet.slice(split),f.driver);
    assert.equal(f.w.document.querySelector('.espide-debug-actions button').disabled,false);
    assert.equal(f.w.document.querySelector('td:last-child').textContent,'řádek: [1] <script>');
    assert.equal(f.w.document.querySelector('script'),null);
  }
});

test('compact pause sequence rollover rejects old and duplicate snapshots', t => {
  const f=fixture(t,breakpointXml); toggleBreakpoint(f,'b');
  const {frame}=f.generate('trace');
  f.debug.filter(frame('p:1:1048575:[1]')+frame('r:1048575')+frame('p:1:0:[2]'),f.driver);
  f.debug.filter(frame('p:1:1048575:[999]')+frame('p:1:0:[999]'),f.driver);
  assert.equal(f.w.document.querySelector('td:last-child').textContent,'2');
  f.debug.filter(frame('r:0')+frame('p:1:0:[999]'),f.driver);
  assert.equal(f.w.document.querySelector('.espide-debug-actions button').disabled,true);
  f.debug.filter(frame('p:1:1:[3]'),f.driver);
  assert.equal(f.w.document.querySelector('td:last-child').textContent,'3');
});

test('variable changes compare complete pauses and survive refresh, acknowledgements and duplicate snapshots', t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const {frame} = f.generate('trace');
  const changed = () => f.w.document.querySelector('.espide-debug-value-changed');
  const pause = (seq, value) => f.debug.filter(frame('p:0:' + seq + ':' + JSON.stringify([value])), f.driver);
  pause(1, '64');
  assert.equal(changed(), null);
  pause(2, '65');
  assert.equal(changed().textContent, '65');
  assert.equal(changed().title, 'debug.previousValue 64');
  f.w.ESPIDE_BLOCKLY_DEBUG_PANEL.refresh();
  pause(2, '65');
  assert.equal(changed().title, 'debug.previousValue 64');
  f.debug.filter(frame('r:2'), f.driver);
  assert.equal(changed().title, 'debug.previousValue 64');
  pause(3, '65');
  assert.equal(changed(), null);
  pause(4, null);
  assert.equal(changed().title, 'debug.previousValue 65');
  pause(5, 'None');
  assert.equal(changed(), null);
});

test('incomplete and stale snapshots do not replace the last complete values', t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const {frame} = f.generate('trace');
  f.debug.filter(frame('p:0:1:[10]'), f.driver);
  f.debug.filter(frame('p:0:2:[]'), f.driver);
  assert.match(f.w.document.querySelector('.espide-debug-status').textContent, /incompleteSnapshot/);
  f.debug.filter(frame('p:0:1:["stale"]'),f.driver);
  assert.equal(f.w.document.querySelector('td:last-child').textContent,'10');
  f.debug.filter(frame('p:0:3:[30]'), f.driver);
  const cell = f.w.document.querySelector('.espide-debug-value-changed');
  assert.equal(cell.title, 'debug.previousValue 10');
  assert.equal(cell.textContent, '30');
  assert.doesNotMatch(f.w.document.querySelector('.espide-debug-status').textContent, /incompleteSnapshot/);
});

test('new uploads reset change history, while completion keeps the final highlighted values', t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const {frame} = f.generate('trace');
  f.debug.filter(frame('p:0:1:[1]') + frame('p:0:2:[2]') + frame('end'), f.driver);
  assert.equal(f.w.document.querySelector('.espide-debug-value-changed').title, 'debug.previousValue 1');
  const next = f.generate('trace');
  f.debug.filter(next.frame('p:0:1:[2]'), f.driver);
  assert.equal(f.w.document.querySelector('.espide-debug-value-changed'), null);
});

test('actual simulator WASM pauses, ignores stale commands, snapshots globals and steps', async t => {
  const f = fixture(t, breakpointXml), {driver, terminal} = simulatorFixture(f);
  toggleBreakpoint(f, 'b');
  f.debug.setMode('trace');
  const code = f.debug.generate(f.ws, {transport: 'simulator', pauseSupported: true});
  const token = parseInt(code.match(/\\x1eDBG([0-9A-F]{2}):/)[1], 16);
  f.debug.start(driver);
  const {loadMicroPython} = await import('../../../simulator_lite/vendor/micropython.mjs');
  let raw = '', commands = 0;
  const mp = await loadMicroPython({
    url: require('node:url').pathToFileURL(path.join(root, '../simulator_lite/vendor/micropython.wasm')).href,
    heapsize: 512 * 1024, linebuffer: false,
    stdout: chunk => { const text = new TextDecoder().decode(new Uint8Array(chunk)); raw += text; driver._writeTerminal(text); f.paint(); },
    stderr: chunk => assert.fail(new TextDecoder().decode(new Uint8Array(chunk)))
  });
  mp.registerJsModule('simhw', {
    poll_interrupt: () => false, flush_stdout() {},
    debug_command() {
      const ready = [...raw.matchAll(/:p:\d+:(\d+):\[[^\x1f]*\]\x1f/g)].at(-1);
      if (!ready || raw.lastIndexOf(':r:') > ready.index) return 0;
      const seq = Number(ready[1]);
      commands++;
      return (((commands === 1 ? token ^ 1 : token) << 22) | (seq << 2) | (seq === 1 ? 2 : 1));
    }
  });
  mp.FS.mkdirTree('/lib');
  mp.FS.writeFile('/lib/machine.py', fs.readFileSync(path.join(root, '../simulator_lite/runtime/machine.py')));
  mp.runPython("import sys; sys.path.insert(0, '/lib'); import machine");
  mp.runPython(code);
  assert.equal(commands, 3);
  assert.match(raw, /:p:1:1:\[1\]\x1f/);
  assert.match(raw, /:p:2:2:\[2\]\x1f/);
  assert.equal(terminal.join(''), '2\r\n');
  assert.equal(f.w.document.querySelector('.espide-debug-panel').dataset.state, 'stopped');
  assert.equal(f.w.document.querySelector('.espide-debug-value-changed').title, 'debug.previousValue 1');
});

test('USB trace writer preserves long Unicode frames in bounded byte writes in actual MicroPython WASM', async t => {
  const f = fixture(t, breakpointXml);
  toggleTracepoint(f, 'b');
  const {code,token} = f.generate('trace', {transport:'usb'});
  const definitions = code.slice(0,code.lastIndexOf('\ntry:\n'));
  const {loadMicroPython} = await import('../../../simulator_lite/vendor/micropython.mjs');
  const decoder = new TextDecoder(), writes = [];
  let raw = '';
  const mp = await loadMicroPython({
    url:require('node:url').pathToFileURL(path.join(root,'../simulator_lite/vendor/micropython.wasm')).href,
    heapsize:512*1024,linebuffer:false,
    stdout:chunk => { const bytes=new Uint8Array(chunk); writes.push(bytes.length); raw+=decoder.decode(bytes,{stream:true}); },
    stderr:chunk => assert.fail(new TextDecoder().decode(new Uint8Array(chunk)))
  });
  mp.runPython(definitions + '\nespide_debug_write(' + JSON.stringify('\x1eDBG'+token+':1:["') +
    " + 'ř😀' * 100 + " + JSON.stringify('"]\x1f') + ')\nespide_debug_end()\n');
  assert.ok(writes.every(length => length <= 64));
  assert.ok(Buffer.byteLength(raw) > 128);
  assert.ok(!raw.includes('\ufffd'));
  const frame=raw.match(new RegExp('\\x1eDBG'+token+':1:(\\[[\\s\\S]*?\\])\\x1f'));
  assert.ok(frame);
  const value=JSON.parse(frame[1])[0];
  assert.equal(value,'ř😀'.repeat(100));
  assert.ok(raw.endsWith('\x1eDBG'+token+':end\x1f'));
});

test('actual simulator WASM changes breakpoint mode through mailbox commands while running', async t => {
  const f = fixture(t, breakpointXml);
  toggleBreakpoint(f, 'b');
  const {code, token} = f.generate('trace', {transport:'simulator'});
  let mailbox = 0, raw = '', requests = [], polls = 0;
  const handled = new Set();
  f.driver.sendDebugCommand = async (receivedToken, sequence, action) => {
    assert.equal(receivedToken, parseInt(token,16));
    requests.push(action);
    mailbox = (receivedToken << 22) | (sequence << 2) | (action === 'm' ? 3 : action === 's' ? 2 : 1);
  };
  const {loadMicroPython} = await import('../../../simulator_lite/vendor/micropython.mjs');
  const mp = await loadMicroPython({
    url:require('node:url').pathToFileURL(path.join(root,'../simulator_lite/vendor/micropython.wasm')).href,
    heapsize:512*1024,linebuffer:false,
    stdout:chunk => {
      const text = new TextDecoder().decode(new Uint8Array(chunk)); raw += text;
      f.debug.filter(text,f.driver); f.paint();
      const ready = /:p:\d+:(\d+):\[[^\x1f]*\]\x1f$/.exec(raw);
      if (ready && !handled.has(ready[1])) {
        handled.add(ready[1]);
        if (ready[1] === '1' || ready[1] === '3') f.debug.setBreakpointMode(false);
        else if (ready[1] === '2') f.debug.command('s');
      } else if (new RegExp('\\x1eDBG'+token+':1:\\[[^\\x1f]*\\]\\x1f$').test(raw) && (raw.match(new RegExp('\\x1eDBG'+token+':1:\\[','g'))||[]).length === 2 && !handled.has('trace')) {
        handled.add('trace'); f.debug.setBreakpointMode(true);
      }
    },
    stderr:chunk => assert.fail(new TextDecoder().decode(new Uint8Array(chunk)))
  });
  mp.registerJsModule('simhw', {poll_interrupt:()=>false,flush_stdout(){},debug_command(){if (++polls > 100) throw new Error('Mode switch stalled: '+raw); const value=mailbox; mailbox=0; return value;}});
  mp.FS.mkdirTree('/lib');
  mp.FS.writeFile('/lib/machine.py',fs.readFileSync(path.join(root,'../simulator_lite/runtime/machine.py')));
  mp.runPython("import sys; sys.path.insert(0, '/lib'); import machine");
  const definitions = code.slice(0,code.lastIndexOf('\ntry:\n'));
  mp.runPython(definitions + '\nfor counter in range(8):\n  espide_debug_hit(1)\n  espide_debug_hit(2)\nespide_debug_end()\n');
  assert.deepEqual(requests,['m','m','s','m']);
  assert.equal((raw.match(/:p:/g)||[]).length,3);
  assert.equal((raw.match(new RegExp('\\x1eDBG'+token+':1:\\[','g'))||[]).length,6);
  assert.match(raw,/:p:2:3:\[3\]\x1f/);
  assert.equal(f.w.document.querySelector('.espide-debug-panel').dataset.state,'stopped');
});

test('panel keeps the toolbar before block descriptions and updates persistent state/action icons', t => {
  const f = fixture(t), api = f.w.ESPIDE_BLOCKLY_DEBUG_PANEL;
  const state = {paused: false, ready: false, block: '', variables: [{name:'counter',value:'1'}]};
  api.update(state);
  const panel = f.w.document.querySelector('.espide-debug-panel');
  const actions = panel.querySelector('.espide-debug-actions');
  const buttons = [...actions.querySelectorAll('button')];
  const status = panel.querySelector('.espide-debug-status');
  assert.ok(actions.compareDocumentPosition(status) & f.w.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(panel.querySelector('.espide-debug-state').textContent, '▶');
  assert.deepEqual(buttons.map(b => b.querySelector('[aria-hidden="true"]').textContent), ['▶', '⏭\uFE0E']);
  api.update({...state, paused: true, ready: true, block: 'long block description '.repeat(100)});
  assert.equal(panel.querySelector('.espide-debug-actions'), actions);
  assert.deepEqual([...actions.querySelectorAll('button')], buttons);
  assert.equal(panel.dataset.state, 'paused');
  assert.equal(panel.querySelector('.espide-debug-state').textContent, '⏸\uFE0E');
  assert.ok(panel.querySelector('.espide-debug-values').contains(panel.querySelector('table')));
  api.finish();
  assert.equal(panel.querySelector('.espide-debug-state').textContent, '■');
  assert.equal(buttons[0].disabled, true);
  assert.match(panel.textContent, /counter/);
  assert.match(panel.textContent, /debug.stopped/);
  api.update(null);
  assert.equal(panel.hidden, true);
});
