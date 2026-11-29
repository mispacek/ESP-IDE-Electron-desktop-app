'use strict';
const sourceDir = require('node:path').resolve(__dirname, '../../js');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(sourceDir, '..', 'index.html'), 'utf8');
const source = html.match(/<!-- Lightweight product telemetry[^]*?<script>([^]*?)<\/script>/)[1];

function fixture() {
  const context = vm.createContext({
    window: {location: {search: ''}}, APP_VERSION: 'test-version', projectMode: 'blocks',
    URLSearchParams, performance: {now: () => 100}, localStorage: {getItem: () => null},
    document: {createElement: () => ({}), head: {appendChild() {}}},
  });
  vm.runInContext(source, context);
  const telemetry = context.window.ESPIDE_TELEMETRY;
  const events = () => Array.from(context.window.dataLayer).filter(args => args[0] === 'event')
    .map(args => ({name: args[1], ...JSON.parse(JSON.stringify(args[2]))}));
  return {context, telemetry, events};
}

test('first_run_success includes an unchanged example once; activated keeps its historical edit requirement', () => {
  const f = fixture();
  f.telemetry.markEditorReady();
  f.telemetry.projectOpened('example', 'blink');
  f.telemetry.markRunSuccess({target: 'device', transport: 'serial'});
  f.telemetry.markRunSuccess({target: 'device', transport: 'serial'});
  assert.equal(f.events().filter(e => e.name === 'first_run_success').length, 1);
  assert.equal(f.events().find(e => e.name === 'first_run_success').edited_before_run, false);
  assert.equal(f.events().filter(e => e.name === 'activated').length, 0);
  f.telemetry.markFirstEdit('blockly');
  f.telemetry.markRunSuccess({target: 'device', transport: 'serial'});
  f.telemetry.markRunSuccess({target: 'device', transport: 'serial'});
  assert.equal(f.events().filter(e => e.name === 'activated').length, 1);
  assert.equal(f.events().filter(e => e.name === 'run_success').length, 4);
  for (const event of f.events()) {
    assert.equal(event.telemetry_source, 'espide_web');
    assert.equal(event.telemetry_schema, 2);
  }
});

test('snapshot preserves mode, project, cleared example and transport across asynchronous changes', () => {
  const f = fixture();
  const original = {...f.telemetry.captureContext(), target: 'device', transport: 'serial'};
  f.context.projectMode = 'text';
  f.telemetry.projectOpened('example', 'changed-during-transfer');
  f.telemetry.track('run_error', {...original, stage: 'upload', error_category: 'connection_error', source_code: 'private'});
  const result = f.events().at(-1);
  assert.equal(result.editor_mode, 'blockly');
  assert.equal(result.project_type, 'empty');
  assert.equal(result.example_id, '');
  assert.equal(result.transport, 'serial');
  assert.equal(result.source_code, undefined);
});

test('programmatic edits are excluded and first edited submission is marked correctly', () => {
  const f = fixture();
  f.telemetry.markEditorReady();
  f.telemetry.beginProgrammaticEdit(); f.telemetry.markFirstEdit('blockly'); f.telemetry.endProgrammaticEdit();
  assert.equal(f.events().filter(e => e.name === 'first_edit').length, 0);
  f.telemetry.markFirstEdit('python');
  f.telemetry.markRunSuccess({transport: 'simulator', target: 'simulator'});
  assert.equal(f.events().find(e => e.name === 'first_run_success').edited_before_run, true);
});

for (const outcome of ['success', 'cancel', 'error']) {
  test(`connection ${outcome} finishes exactly once and retains the initiating context`, () => {
    const f = fixture();
    vm.runInContext(html.slice(html.indexOf('    function classifyTelemetryRunError('),
      html.indexOf('    // Release the previous device,')), f.context);
    const finish = f.context.beginConnectionTelemetry('serial');
    f.telemetry.projectOpened('example', 'new-project');
    finish(outcome, Object.assign(new Error('private serial path'), {code: 'USB_REPL_NOT_CONFIRMED'}));
    finish('error', new Error('cleanup failed'));
    const events = f.events().filter(e => e.name.startsWith('device_connect_'));
    assert.deepEqual(events.map(e => e.name), ['device_connect_attempt', 'device_connect_' + outcome]);
    assert.equal(events[1].project_type, 'empty');
    assert.equal(events[1].transport, 'serial');
    assert.equal(events[1].stage, outcome === 'error' ? 'repl' : undefined);
    assert.doesNotMatch(JSON.stringify(events), /private serial path|cleanup failed/);
  });
}
