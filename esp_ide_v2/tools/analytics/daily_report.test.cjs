'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, 'esp-ide-ga4-daily.gs'), 'utf8');
const serializable = value => JSON.parse(JSON.stringify(value));

function fixture(handler = () => []) {
  const requests = [], sheets = new Map();
  const spreadsheet = {
    getSheetByName: name => sheets.get(name),
    insertSheet(name) {
      const sheet = {cells: new Map([['A2', 'old timestamp']]), clears: 0,
        getFilter: () => null, clear() { this.clears++; this.cells.clear(); },
        getRange(...args) {
          const address = args.join(',');
          const range = {setValue(value) { sheet.cells.set(address, value); return range; },
            setValues(value) { sheet.cells.set(address, serializable(value)); return range; }};
          for (const method of ['setFontWeight', 'setFontSize', 'setBackground', 'setWrap', 'setNumberFormat']) range[method] = () => range;
          return range;
        },
        setFrozenRows() {}, getDataRange: () => ({createFilter() {}}), autoResizeColumns() {},
      };
      sheets.set(name, sheet); return sheet;
    },
    setSpreadsheetTimeZone() {},
  };
  const context = vm.createContext({
    console: {error() {}}, Utilities: {formatDate: (_, __, format) => format === 'yyyyMMdd' ? '20261019' : '2026-10-19 06:45'},
    SpreadsheetApp: {getActiveSpreadsheet: () => spreadsheet},
    AnalyticsData: {Properties: {runReport(request, property) {
      requests.push(serializable(request)); assert.equal(property, 'properties/488897648');
      const result = handler(request);
      if (!Array.isArray(result)) return result;
      return {dimensionHeaders: request.dimensions, metricHeaders: request.metrics, rowCount: result.length,
        rows: result.map(row => ({dimensionValues: row.slice(0, request.dimensions.length).map(value => ({value: String(value)})),
          metricValues: row.slice(request.dimensions.length).map(value => ({value: String(value)}))}))};
    }}},
  });
  vm.runInContext(source, context);
  return {context, requests, sheets, spreadsheet};
}

test('clean reports require both producer and schema, historical queries remain unfiltered', () => {
  const f = fixture();
  f.context.fetchReport_(['date'], ['eventCount'], ['editor_ready'], true);
  assert.deepEqual(f.requests[0].dimensionFilter.andGroup.expressions.slice(1).map(e => [e.filter.fieldName, e.filter.stringFilter.value]),
    [['customEvent:telemetry_source', 'espide_web'], ['customEvent:telemetry_schema', '2']]);
  f.context.fetchReport_(['date'], ['eventCount'], ['activated'], false);
  assert.equal(f.requests[1].dimensionFilter.filter.fieldName, 'eventName');
});

test('daily summary retires the false activation conversion and counts cancellations separately', () => {
  const f = fixture(() => [
    ['20261018', 'editor_ready', 40, 31], ['20261018', 'first_edit', 20, 19], ['20261018', 'activated', 47, 32],
    ['20261018', 'run_attempt', 70, 11], ['20261018', 'run_success', 43, 3], ['20261018', 'run_error', 27, 10],
    ['20261018', 'device_connect_attempt', 39, 12], ['20261018', 'device_connect_success', 13, 6],
    ['20261018', 'device_connect_cancel', 20, 8], ['20261018', 'device_connect_error', 5, 2],
  ]);
  const report = serializable(f.context.buildDailySummary_(false));
  assert.equal(report.data[0][4], '');
  assert.equal(report.data[0][8], 43 / 70);
  assert.deepEqual(report.data[0].slice(17, 21), [20, 5, 0, 1]);
  assert.equal(report.data[0][21], 'D-1: předběžné');
  assert.deepEqual(report.percentColumns, [9, 12]);
  assert.equal(report.header.length, report.data[0].length);
});

test('no attempts means an undefined proportion, not zero success', () => {
  const f = fixture(() => [['20261017', 'editor_ready', 2, 2]]);
  const row = f.context.buildDailySummary_(true).data[0];
  assert.equal(row[8], ''); assert.equal(row[11], '');
  assert.equal(row[21], 'D-2: předběžné');
  assert.match(f.context.dataAge_('20261016'), /stabilnější/);
});

test('activation audit marks incomplete context without inventing its origin', () => {
  const f = fixture(() => [['20261018', '(not set)', '(not set)', '(not set)', 43, 32],
    ['20261018', 'v1', 'device', 'serial', 3, 1]]);
  const report = f.context.buildActivationAudit_();
  assert.equal(report.data[0].at(-1), 'neúplný kontext');
  assert.equal(report.data[1].at(-1), 'kontext vyplněn');
});

test('missing custom definitions preserve previous data, refresh other tabs and fail the execution', () => {
  const f = fixture(request => {
    if (request.dimensionFilter.andGroup) throw new Error('Unknown telemetry_schema custom dimension');
    return [];
  });
  const stale = f.spreadsheet.insertSheet('11_Cisty_souhrn'); stale.cells.set('data', 'old data');
  const manual = f.spreadsheet.insertSheet('10_Problemy'); manual.cells.set('data', 'manual analysis');
  assert.throws(() => f.context.refreshEspIdeAnalytics(), /Unknown telemetry_schema/);
  assert.equal(stale.clears, 0);
  assert.equal(stale.cells.get('data'), 'old data');
  assert.equal(stale.cells.get('A2'), 'old timestamp');
  assert.match(stale.cells.get('A3'), /CHYBA OBNOVENÍ/);
  assert.equal(manual.cells.get('data'), 'manual analysis');
  assert.equal(manual.clears, 0);
  assert.equal(f.sheets.get('09_Verze').clears, 1);
});

test('startup query uses average metrics, successful empty results are explicitly labelled', () => {
  const f = fixture(); f.context.refreshEspIdeAnalytics();
  const start = f.requests.find(r => r.metrics.some(m => m.name.includes('startup_total_ms')));
  assert.deepEqual(start.metrics.slice(2).map(m => m.name), ['averageCustomEvent:startup_total_ms', 'averageCustomEvent:startup_sw_ms']);
  assert.match(f.sheets.get('14_Cisty_start').cells.get('A3'), /Dotaz uspěl bez řádků/);
});

test('truncated responses fail and API sampling/threshold warnings remain visible', () => {
  const f = fixture(() => ({rowCount: 2, rows: []}));
  assert.throws(() => f.context.fetchReport_(['date'], ['eventCount'], ['editor_ready']), /limit řádků/);
  const g = fixture(() => ({metadata: {dataLossFromOtherRow: true, subjectToThresholding: true, samplingMetadatas: [{}]}}));
  assert.match(g.context.fetchReport_(['date'], ['eventCount'], ['editor_ready']).note, /other.*prahování.*vzorkování/);
});
