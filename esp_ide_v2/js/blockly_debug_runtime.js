/*
 * MicroPython helper templates. Return source lines for blockly_debug.js;
 * these builders do not execute Python or send anything to the device.
 * JavaScript comments in this file are not included in generated Python.
 */
(function (global) {
  'use strict';
  function value({placeholder, finite}) {
    // Preserve native numbers while JSON and JavaScript can represent them.
    // Use text for large integers and non-JSON numeric values such as NaN/inf.
    // Limit collection depth and item count, including for cyclic structures.
    return [
      'def ' + placeholder + '(value, depth=0):',
      '  kind = type(value)',
      '  if kind is int and not -9007199254740991 <= value <= 9007199254740991 or kind is float and not ' + finite + '(value):',
      '    return str(value)[:160]',
      '  if kind in (int, float, bool, type(None)):',
      '    return value',
      '  if kind is str:',
      '    result = repr(value[:120])',
      "    return result[:160] + ('...' if len(value) > 120 or len(result) > 160 else '')",
      '  if kind in (list, tuple, dict):',
      '    if depth >= 2:',
      "      return '<' + kind.__name__ + ':' + str(len(value)) + '>'",
      '    parts = []',
      '    for key in value:',
      '      if len(parts) == 6:',
      "        parts.append('...')",
      '        break',
      "      parts.append(str(" + placeholder + "(key, depth+1)) + ': ' + str(" + placeholder + "(value[key], depth+1)) if kind is dict else str(" + placeholder + '(key, depth+1)))',
      "    return ('{' if kind is dict else '[') + ', '.join(parts)[:160] + ('}' if kind is dict else ']')",
      "  return '<' + kind.__name__[:120] + '>'"
    ];
  }
  // The tested USB output lost long writes even when write() reported success.
  // Chunks of 64 BYTES preserved the entire payload without adding delays.
  // A chunk may split a UTF-8 character, so IDE drivers decode incrementally.
  function write(placeholder) {
    return [
      'def ' + placeholder + '(frame):',
      '  import sys',
      '  data = frame.encode()',
      '  for offset in range(0, len(data), 64):',
      '    sys.stdout.buffer.write(data[offset:offset+64])'
    ];
  }
  function emit(expression, writer) {
    return writer ? writer + '(' + expression + ')' : 'print(' + expression + ", end='')";
  }
  function trace({placeholder, token, names, value, writer, pause}) {
    // Both point types share this sender. seq=None means tracing; a sequence
    // number adds the pause header. Each snapshot is one logical frame.
    // An empty variable list does not even need the JSON import.
    const payload = names ? "json.dumps(values, separators=(',', ':'))" : "'[]'";
    return [
      'def ' + placeholder + '(block' + (pause ? ', seq=None' : '') + '):',
      ...(names ? [
        '  import json',
        '  namespace = globals()',
        '  values = [' + value + '(namespace.get(name)) for name in ' + names + ']'
      ] : []),
      ...(pause ? ["  block = str(block) if seq is None else 'p:' + str(block) + ':' + str(seq)"] : []),
      '  ' + emit("'\\x1eDBG" + token + ":' + str(block) + ':' + " + payload + " + '\\x1f'", writer)
    ];
  }
  function control({placeholder, token, simulator}) {
    // State: [stop at breakpoints, latest mode revision, partial command, poller].
    // Without seq, accept mode changes only; with seq, also accept matching c/s.
    // Returns: 0 = wait, 1 = continue, 2 = step, 3 = monitor without stopping.
    const frame = '\\x1eDBG' + token + ':';
    const lines = [
      'def ' + placeholder + '(seq=None, state=[True, 0, "", None]):',
      '  revision = None',
      '  action = 0'
    ];
    // A paused worker cannot process its regular RPC queue. The simulator reads
    // a shared slot: token << 22 | payload << 2 | action. Keep this aligned with
    // debugCommand() in simulator_lite/embed.js; action 3 carries revision/flag.
    if (simulator) lines.push(
      '  import simhw',
      '  command = int(simhw.debug_command())',
      '  if command and (command >> 22) == ' + parseInt(token, 16) + ':',
      '    payload = (command >> 2) & 1048575',
      '    if command & 3 == 3:',
      '      revision, enabled = payload >> 1, bool(payload & 1)',
      '    elif seq is not None and payload == seq:',
      '      action = command & 3'
    );
    // USB, BLE and WebREPL use stdin. Poll without blocking, retain partial
    // commands between calls, and bound the amount of buffered input text.
    else lines.push(
      '  import sys, select',
      '  if state[3] is None:',
      '    state[3] = select.poll()',
      '    state[3].register(sys.stdin, select.POLLIN)',
      '  for _ in range(64):',
      '    if not state[3].poll(0):',
      '      break',
      '    char = sys.stdin.read(1)',
      '    state[2] = (state[2] + char)[-48:]',
      "    if char == '\\n':",
      "      parts = state[2].strip().split(':')",
      "      state[2] = ''",
      "      if parts[0] != '@DBG" + token + "':",
      '        continue',
      "      if len(parts) == 4 and parts[1] == 'm' and parts[2].isdigit() and parts[3] in ('0', '1'):",
      "        revision, enabled = int(parts[2]), parts[3] == '1'",
      '        break',
      "      if len(parts) == 3 and seq is not None and parts[1] == str(seq) and parts[2] in ('c', 's'):",
      "        action = 1 if parts[2] == 'c' else 2",
      '        break'
    );
    lines.push(
      '  if revision is not None and state[1] <= revision <= 524287:',
      '    state[0], state[1] = enabled, revision',
      "    print('" + frame + "m:' + str(revision) + ':' + str(int(enabled)) + '\\x1f', end='')",
      '  return action if state[0] else 3'
    );
    return lines;
  }
  function build({placeholder, time, token, breakpoints, control, trace}) {
    // Hit state: [highlight time, stepping, reentrancy guard, pause sequence].
    // Point locations are fixed at upload; only their behavior changes at runtime.
    // Short polling sleeps occur only while paused; monitoring does not wait.
    const frame = '\\x1eDBG' + token + ':';
    const lines = [
      'def ' + placeholder + '(block, state=[None, False, False, 0]):',
      '  if state[2]:',
      '    return',
      '  if block in (' + breakpoints.join(',') + (breakpoints.length ? ',' : '') + ') or state[1]:',
      '    state[2] = True',
      '    try:',
      '      if ' + control + '() == 3:',
      '        state[1] = False',
      '        ' + trace + '(block)',
      '        return',
      '      state[3] = (state[3] + 1) & 1048575',
      '      ' + trace + '(block, state[3])'
    ];
    lines.push(
      '      while True:',
      '        command = ' + control + '(state[3])',
      '        if command:',
      '          state[1] = command == 2',
      '          break',
      '        ' + time + '.sleep_ms(10)'
    );
    lines.push(
      "      print('" + frame + "r:' + str(state[3]) + '\\x1f', end='')",
      '    finally:',
      '      state[2] = False'
    );
    return lines;
  }
  global.ESPIDE_BLOCKLY_DEBUG_RUNTIME = {build, value, trace, control, write};
})(window);
