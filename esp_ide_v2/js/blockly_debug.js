/*
 * Coordinates Blockly instrumentation, transport input and the debugger panel.
 * generate() prepares an upload, start() binds its transport driver, and
 * filter() separates debug frames from ordinary program output.
 * blockly_breakpoints.js owns point markers, blockly_debug_runtime.js builds
 * Python helpers, and blockly_debug_panel.js renders the window.
 */
(function (global) {
  'use strict';
  const START = '\x1eDBG';
  const DELAYS = {off: 0, trace: 0, slow100: 100, slow250: 250, slow: 500, slow1000: 1000};
  let tokenNumber = null;
  let mode = 'off', session = null, paint = null, nextBlock = null, panelPaint = null;
  // Keep partial frames per driver so chunks from separate connections cannot mix.
  const pending = new WeakMap();
  const text = key => global.__espideI18n?.t('debug.' + key) || key;
  function updatePanel() {
    global.ESPIDE_BLOCKLY_DEBUG_PANEL?.update(session?.driver && (session.hasBreakpoints || session.hasTracepoints) ? session.ui : null);
  }
  try { mode = normalize(JSON.parse(localStorage.getItem('userSettings') || '{}').blocklyDebugMode); } catch (_) {}

  function normalize(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DELAYS, value) ? value : 'off';
  }
  function getMode() { return mode; }
  // This setting applies to the next generated program. The live switch for
  // stopping at breakpoints is handled separately by setBreakpointMode().
  function setMode(value) {
    mode = normalize(value);
    try {
      const settings = JSON.parse(localStorage.getItem('userSettings') || '{}');
      settings.blocklyDebugMode = mode;
      localStorage.setItem('userSettings', JSON.stringify(settings));
      if (global.userSettings) global.userSettings.blocklyDebugMode = mode;
    } catch (_) {}
    if (mode === 'off') clearHighlight();
    if (mode === 'off' && !session?.driver) global.ESPIDE_BLOCKLY_DEBUG_PANEL?.update(null);
    return mode;
  }
  function clearHighlight() {
    if (paint !== null) global.cancelAnimationFrame(paint);
    paint = null;
    nextBlock = null;
    if (session) session.workspace.highlightBlock(null);
  }
  function stop() {
    clearHighlight();
    // A short program can finish before the next animation frame. Commit its
    // latest received values before disposing the session.
    renderTrace();
    cancelTracePaint();
    if (session?.driver && (session.hasBreakpoints || session.hasTracepoints)) global.ESPIDE_BLOCKLY_DEBUG_PANEL?.finish();
    if (session) session.workspace.removeChangeListener(session.onChange);
    session = null;
  }
  function cancelTracePaint() {
    if (panelPaint !== null) global.cancelAnimationFrame(panelPaint);
    panelPaint = null;
    if (session) session.pendingTrace = null;
  }
  function compareSnapshot(values) {
    // Compare with the previous DISPLAYED snapshot. Fast tracepoints may deliver
    // intermediate snapshots that never reach the screen.
    const previous = session.previousSnapshot;
    const variables = values.map((value, index) => ({name:session.variables[index].name, value,
      changed:previous !== null && previous[index] !== value,
      previous:previous === null ? undefined : previous[index]}));
    session.previousSnapshot = values.slice();
    return variables;
  }
  function renderTrace() {
    if (!session?.pendingTrace || session.ui.paused) return;
    const latest = session.pendingTrace;
    session.pendingTrace = null;
    session.ui.variables = compareSnapshot(latest.values);
    session.ui.monitoring = true;
    session.ui.block = session.workspace.getBlockById(session.ids[latest.block])?.toString(70) || String(latest.block);
    session.ui.ready = false;
    updatePanel();
  }
  function parseSnapshot(payload) {
    // Variable order is known from generation; only a value array crosses the wire.
    // Validate the whole array before allowing it to replace any table values.
    let values;
    try { values = JSON.parse(payload); } catch (_) { return null; }
    if (!Array.isArray(values) || values.length !== session.variables.length ||
        values.some(value => value !== null && !['string','boolean','number'].includes(typeof value) ||
          typeof value === 'string' && value.length > 512 || typeof value === 'number' && !Number.isFinite(value))) return null;
    return values.map(value => value === null ? 'None' :
      typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value));
  }
  function handleTraceFrame(block, payload) {
    if (!session.tracepoints.has(block) || session.ui.paused) return;
    const values = parseSnapshot(payload);
    if (!values) return;
    session.pendingTrace = {block, values};
    // Do not throttle input. Keep only the latest values for the next animation
    // frame instead of queuing thousands of table updates.
    if (panelPaint !== null) return;
    panelPaint = global.requestAnimationFrame(() => {
      panelPaint = null;
      renderTrace();
    });
  }
  function highlight(id) {
    nextBlock = id;
    if (paint !== null) return;
    paint = global.requestAnimationFrame(() => {
      paint = null;
      if (session && mode !== 'off') session.workspace.highlightBlock(nextBlock);
    });
  }

  /*
   * Frames start with \x1eDBGtt: and end with \x1f; tt identifies the run.
   * Payloads: block = highlight; block:[values] = tracepoint;
   * p:block:pause:[values] = breakpoint; r:pause = resume acknowledgement;
   * m:revision:0|1 = breakpoint-mode acknowledgement; end = program finished.
   *
   * Drivers pass decoded text, but transport chunks need not align with frames.
   * Filter only the terminal display; raw REPL and File Manager buffers retain
   * the original incoming data.
   */
  function filter(text, driver) {
    let buffer = (pending.get(driver) || '') + text, output = '';
    pending.delete(driver);
    while (buffer) {
      const start = buffer.indexOf(START);
      if (start < 0) {
        // The final characters may be the beginning of a split \x1eDBG marker.
        let tail = Math.min(START.length - 1, buffer.length);
        while (tail && !START.startsWith(buffer.slice(-tail))) tail--;
        output += tail ? buffer.slice(0, -tail) : buffer;
        if (tail) pending.set(driver, buffer.slice(-tail));
        break;
      }
      output += buffer.slice(0, start);
      buffer = buffer.slice(start);
      const end = buffer.indexOf('\x1f', START.length);
      const capacity = session?.driver === driver ? Math.max(2048, session.variables.length * 1024 + 64) : 2048;
      // Resynchronize at the next frame start after a dropped chunk. A partial
      // BLE notification must not swallow the next complete snapshot.
      const restart = buffer.indexOf(START, START.length);
      if (restart >= 0 && (end < 0 || restart < end)) { buffer = buffer.slice(restart); continue; }
      if (end < 0 && buffer.length <= capacity) { pending.set(driver, buffer); break; }
      if (end < 0 || end > capacity) {
        output += buffer[0]; buffer = buffer.slice(1); continue;
      }
      const frame = buffer.slice(START.length, end);
      const match = /^([0-9A-F]{2}):(\d+:\[[\s\S]*\]|\d+|end|m:\d+:[01]|p:\d+:\d+:\[[\s\S]*\]|r:\d+)$/.exec(frame);
      if (!match) output += buffer.slice(0, end + 1);
      else if (session && session.driver === driver && match[1] === session.token) {
        if (match[2] === 'end') stop();
        else if (match[2].startsWith('m:')) {
          const [, revision, enabled] = match[2].split(':');
          if (Number(revision) === session.modeRevision) {
            session.ui.breakpointMode = enabled === '1';
            session.ui.modePending = false;
            session.ui.modeSending = false;
            session.ui.error = null;
            updatePanel();
          }
        }
        else if (/^\d+:\[/.test(match[2])) {
          const split = match[2].indexOf(':');
          handleTraceFrame(Number(match[2].slice(0, split)), match[2].slice(split + 1));
        }
        else if (match[2].includes(':')) handlePauseFrame(match[2]);
        else if (mode !== 'off' && session.valid) {
          const id = session.ids[Number(match[2])];
          if (id !== undefined) highlight(id);
        }
      }
      buffer = buffer.slice(end + 1);
    }
    return output;
  }

  function handlePauseFrame(payload) {
    if (!session?.hasBreakpoints) return;
    const ui = session.ui;
    const pause = /^p:(\d+):(\d+):([\s\S]+)$/.exec(payload);
    if (pause) {
      const block = Number(pause[1]), seq = Number(pause[2]);
      if (!Number.isInteger(seq) || seq > 1048575 || session.ids[block] === undefined) return;
      // Pause numbers wrap at 20 bits. Modular distance distinguishes newer
      // snapshots from stale ones; duplicates must not reset change history.
      if (seq === session.snapshotSequence || session.pauseSequence !== undefined &&
          ((seq - session.pauseSequence + 1048576) % 1048576) >= 524288) return;
      cancelTracePaint();
      session.pauseSequence = seq;
      ui.paused = true; ui.ready = false; ui.sending = false; ui.error = null;
      ui.monitoring = false;
      const id = session.ids[block];
      ui.block = session.workspace.getBlockById(id)?.toString(70) || id;
      if (session.valid) highlight(id);
      const values = parseSnapshot(pause[3]);
      if (!values) ui.error = text('incompleteSnapshot');
      else {
        // Enable commands only after receiving complete values for this pause.
        ui.variables = compareSnapshot(values);
        ui.ready = true;
        session.snapshotSequence = seq;
      }
    } else {
      if (!ui.paused || Number(payload.slice(2)) !== session.pauseSequence) return;
      ui.paused = false; ui.ready = false; ui.sending = false;
    }
    updatePanel();
  }

  async function command(action) {
    // c = continue, s = execute one block and pause before the next. The pause
    // number prevents a delayed command from releasing a different stop.
    const active = session;
    if (!active?.driver || !active.ui.ready || active.ui.sending || active.ui.modePending || !['c', 's'].includes(action)) return;
    active.ui.sending = true; active.ui.error = null; updatePanel();
    try {
      if (active.driver._ft_active || active.driver._ft_sending || active.driver.inRawMode || active.driver.mute_terminal) throw new Error(text('sendFailed'));
      if (active.transport === 'simulator') {
        await active.driver.sendDebugCommand(parseInt(active.token, 16), active.pauseSequence, action);
      } else {
        await active.driver.sendData('@DBG' + active.token + ':' + active.pauseSequence + ':' + action + '\n');
      }
    } catch (error) {
      if (session !== active) return;
      active.ui.sending = false; active.ui.error = text('sendFailed'); updatePanel();
    }
  }

  async function setBreakpointMode(enabled) {
    // Sending is not confirmation. The panel waits for the same revision to be
    // acknowledged when the program reaches its next control checkpoint.
    const active = session;
    if (!active?.driver || !active.hasBreakpoints || active.ui.modeSending || active.ui.sending) return;
    const revision = ++active.modeRevision;
    if (revision > 524287) return;
    const previous = active.ui.breakpointMode;
    active.ui.breakpointMode = !!enabled;
    active.ui.modePending = true;
    active.ui.modeSending = true;
    active.ui.error = null;
    updatePanel();
    try {
      if (active.driver._ft_active || active.driver._ft_sending || active.driver.inRawMode || active.driver.mute_terminal) throw new Error(text('sendFailed'));
      if (active.transport === 'simulator') {
        await active.driver.sendDebugCommand(parseInt(active.token, 16), revision * 2 + Number(!!enabled), 'm');
      } else {
        await active.driver.sendData('@DBG' + active.token + ':m:' + revision + ':' + Number(!!enabled) + '\n');
      }
      if (session === active) { active.ui.modeSending = false; updatePanel(); }
    } catch (_) {
      if (session !== active) return;
      active.ui.breakpointMode = previous;
      active.ui.modePending = false; active.ui.modeSending = false;
      active.ui.error = text('sendFailed'); updatePanel();
    }
  }

  function generate(workspace, options = {}) {
    stop();
    global.ESPIDE_BLOCKLY_DEBUG_PANEL?.update(null);
    const generator = global.Blockly.Python;
    if (mode === 'off') return generator.workspaceToCode(workspace);
    if (tokenNumber === null) tokenNumber = global.crypto.getRandomValues(new Uint8Array(1))[0];
    const token = (tokenNumber++ & 255).toString(16).padStart(2, '0').toUpperCase();
    const ids = [], numbers = new Map();
    // Replace long Blockly IDs with sequential numbers for this upload. Its run
    // token distinguishes incoming frames from earlier programs.
    const variables = [];
    const marked = new Set(workspace.getAllBlocks(false).filter(block =>
      block.isEnabled() && global.ESPIDE_BREAKPOINTS?.has(block)).map(block => block.id));
    const traced = new Set(workspace.getAllBlocks(false).filter(block =>
      block.isEnabled() && global.ESPIDE_BREAKPOINTS?.isTracepoint(block)).map(block => block.id));
    const transport = options.transport || 'usb';
    let hasBreakpoints = false, hasTracepoints = false, traceFunction;
    const tracepoints = new Set();
    const saved = {};
    // Blockly shares this generator with the normal Python preview. Temporary
    // hooks apply only to this call and are always restored below.
    for (const key of ['init', 'finish', 'injectId', 'STATEMENT_PREFIX', 'STATEMENT_SUFFIX']) saved[key] = generator[key];
    let prefix, done;
    const delayMs = DELAYS[mode];
    try {
      generator.init = function (ws) {
        saved.init.call(this, ws);
        const time = this.nameDB_.getDistinctName('espide_debug_time', global.Blockly.Names.DEVELOPER_VARIABLE_TYPE);
        this.definitions_.espide_debug_import = 'import utime as ' + time;
        if (marked.size || traced.size) {
          for (const variable of ws.getAllVariables()) {
            variables.push({name: variable.name, python: this.nameDB_.getName(variable.getId(), global.Blockly.VARIABLE_CATEGORY_NAME)});
          }
          variables.sort((a, b) => a.name.localeCompare(b.name, 'cs'));
        }
        // The 50 ms limit applies only to highlighting. Variable snapshots use
        // an unthrottled helper; slow modes have their own explicit delay.
        const traceLines = [
          'def ' + this.FUNCTION_NAME_PLACEHOLDER_ + '(block, state=[None]):',
          '  now = ' + time + '.ticks_ms()',
          delayMs ? '  if state[0] is not None:' : '  if state[0] is not None and ' + time + '.ticks_diff(now, state[0]) < 50:',
          delayMs ? '    ' + time + '.sleep_ms(' + delayMs + ')' : '    return',
          '  state[0] = now',
          "  print('\\x1eDBG" + token + ":' + str(block) + '\\x1f', end='')"
        ];
        const hit = this.provideFunction_('espide_debug_hit', traceLines);
        if (traced.size) traceFunction = this.nameDB_.getDistinctName('espide_debug_trace', global.Blockly.Names.DEVELOPER_VARIABLE_TYPE);
        this.espideDebugFunction_ = {hit, time, traceLines};
        done = this.provideFunction_('espide_debug_end', [
          'def ' + this.FUNCTION_NAME_PLACEHOLDER_ + '():',
          ...(delayMs ? ['  ' + time + '.sleep_ms(' + delayMs + ')'] : []),
          "  print('\\x1eDBG" + token + ":end\\x1f', end='')"
        ]);
        prefix = hit + '(%1)\n';
        this.STATEMENT_PREFIX = prefix;
        this.STATEMENT_SUFFIX = null;
      };
      generator.injectId = function (template, block) {
        // Intercept only our own prefix and delegate other generator hooks.
        // Tracepoint values are captured before the marked block executes.
        if (template !== prefix) return saved.injectId.call(this, template, block);
        if (!numbers.has(block.id)) { numbers.set(block.id, ids.length); ids.push(block.id); }
        const index = numbers.get(block.id);
        return template.replace('%1', String(index)) + (traced.has(block.id) ? traceFunction + '(' + index + ')\n' : '');
      };
      generator.finish = function (code) {
        // A point inside a disabled branch may never have been generated.
        // Include helpers only for points that actually occur in the output.
        const breakpoints = [...marked].filter(id => numbers.has(id)).map(id => numbers.get(id));
        hasBreakpoints = breakpoints.length > 0;
        for (const block of breakpoints) tracepoints.add(block);
        for (const id of traced) if (numbers.has(id)) tracepoints.add(numbers.get(id));
        hasTracepoints = [...traced].some(id => numbers.has(id));
        const runtime = global.ESPIDE_BLOCKLY_DEBUG_RUNTIME;
        let names, writer;
        // With no variables, send [] directly. Formatters, imports and variable
        // names would only waste space on the device.
        if ((hasBreakpoints || hasTracepoints) && variables.length) {
          names = this.nameDB_.getDistinctName('espide_debug_names', global.Blockly.Names.DEVELOPER_VARIABLE_TYPE);
          this.definitions_.espide_debug_names = names + ' = ' + JSON.stringify(variables.map(item => item.python));
          if (transport === 'usb') writer = this.provideFunction_('espide_debug_write', runtime.write(this.FUNCTION_NAME_PLACEHOLDER_));
        }
        if (hasTracepoints || hasBreakpoints) {
          if (!traceFunction) traceFunction = this.nameDB_.getDistinctName('espide_debug_trace', global.Blockly.Names.DEVELOPER_VARIABLE_TYPE);
          let value;
          if (variables.length) {
            const finite = this.nameDB_.getDistinctName('espide_debug_finite', global.Blockly.Names.DEVELOPER_VARIABLE_TYPE);
            this.definitions_.espide_debug_math = 'from math import isfinite as ' + finite;
            value = this.provideFunction_('espide_debug_value', runtime.value({placeholder:this.FUNCTION_NAME_PLACEHOLDER_, finite}));
          }
          this.definitions_.espide_debug_trace = runtime.trace({placeholder:traceFunction, token, names, value, writer, pause:hasBreakpoints}).join('\n');
        }
        if (hasBreakpoints) {
          // A legacy bridge may omit this flag. Never upload a blocking debug
          // helper until the current simulator explicitly confirms support.
          if (transport === 'simulator' && options.pauseSupported !== true) throw new Error(text('simulatorUnavailable'));
          if (!['usb', 'ble', 'ws', 'simulator'].includes(transport) || options.pauseSupported === false) throw new Error(text('unsupported'));
          const fn = this.espideDebugFunction_;
          const control = this.provideFunction_('espide_debug_control', runtime.control({placeholder:this.FUNCTION_NAME_PLACEHOLDER_, token, simulator:transport === 'simulator'}));
          const lines = global.ESPIDE_BLOCKLY_DEBUG_RUNTIME.build({
            placeholder: fn.hit, time: fn.time, token, breakpoints,
            control, trace:traceFunction
          });
          this.definitions_.espide_debug_hit = lines.concat(fn.traceLines.slice(1)).join('\n');
        }
        // Emit the end frame on normal completion, Python exceptions and Ctrl+C.
        return saved.finish.call(this, 'try:\n' + this.prefixLines(code || 'pass\n', this.INDENT) +
          'finally:\n' + this.INDENT + done + '()\n');
      };
      const code = generator.workspaceToCode(workspace);
      const onChange = event => {
        // Moving a block does not invalidate the mapping. Program edits do:
        // uploaded code must not highlight a modified workspace as if it matched.
        const changesConnections = event.type !== 'move' ||
          event.oldParentId !== event.newParentId || event.oldInputName !== event.newInputName;
        if (!event.isUiEvent && changesConnections &&
            !(global.Blockly.Events.isUiEvent && global.Blockly.Events.isUiEvent(event))) {
          if (session) session.valid = false;
          clearHighlight();
        }
      };
      session = {workspace, token, ids, onChange, valid: true, driver: null, transport, variables,
        hasBreakpoints, hasTracepoints, tracepoints, previousSnapshot: null, snapshotSequence: null,
        modeRevision: 0,
        ui: {paused: false, ready: false, block: '', variables: [], hasBreakpoints, breakpointMode:true, modePending:false, modeSending:false}};
      workspace.addChangeListener(onChange);
      return code;
    } finally {
      // Restore even after generation fails, so instrumentation cannot leak
      // into later uploads or the ordinary Python preview.
      for (const key of Object.keys(saved)) generator[key] = saved[key];
      delete generator.espideDebugFunction_;
    }
  }
  function start(driver) {
    pending.delete(driver);
    if (session) session.driver = driver;
    updatePanel();
  }
  function disconnected(driver) {
    pending.delete(driver);
    if (session && session.driver === driver) stop();
  }
  global.ESPIDE_BLOCKLY_DEBUG = {getMode, setMode, generate, start, stop, filter, disconnected, command, setBreakpointMode,
    ownsInput: () => !!session?.driver && session.hasBreakpoints,
    hasSnapshots: () => !!session?.driver && (session.hasBreakpoints || session.hasTracepoints),
    isRunning: () => !!session?.driver};
})(window);
