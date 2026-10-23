/**
 * ESP IDE — denní přehled GA4, revize měření 2.
 * Nahrazuje Code.gs ve STÁVAJÍCÍ tabulce; nemění pravidla událostí v GA4.
 * Postup a požadované vlastní definice: Dokumentace/docs/editor/mereni-pouzivani.md.
 * Původních devět listů zůstává dostupných; list 10_Problemy není spravován skriptem.
 */
const ESPIDE_GA4 = Object.freeze({
  propertyId: '488897648',
  timeZone: 'Europe/Prague',
  lookbackDays: 14,
  eventNames: [
    'editor_ready', 'first_edit', 'activated', 'first_run_success', 'mode_switch',
    'project_open', 'example_open', 'run_attempt', 'run_success', 'run_error',
    'device_connect_attempt', 'device_connect_success', 'device_connect_cancel',
    'device_connect_error', 'project_save', 'welcome_choice', 'run_connect_prompt',
    'run_connect_choice', 'repl_diagnostic_shown', 'repl_diagnostic_choice',
  ],
});

function setupEspIdeAnalytics() {
  // Replace only this report's trigger; preserve other automation in the project.
  ScriptApp.getProjectTriggers().forEach((trigger) => {
    if (trigger.getHandlerFunction() === 'refreshEspIdeAnalytics') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('refreshEspIdeAnalytics').timeBased().atHour(6).nearMinute(45)
    .everyDays(1).inTimezone(ESPIDE_GA4.timeZone).create();
  refreshEspIdeAnalytics();
}

function refreshEspIdeAnalytics() {
  const counts = ['eventCount', 'totalUsers'];
  const connections = ['device_connect_attempt', 'device_connect_success', 'device_connect_cancel', 'device_connect_error'];
  const runs = ['run_attempt', 'run_success', 'run_error', 'first_run_success'];
  const reports = [
    {sheet: '01_Denni_souhrn', title: 'Denní souhrn — všechny verze', build: () => buildDailySummary_(false)},
    {sheet: '02_Udalosti', title: 'Události podle dne', dimensions: ['date', 'eventName'], metrics: counts, events: ESPIDE_GA4.eventNames},
    {sheet: '03_Spusteni', title: 'Spuštění a chyby — všechny verze',
      dimensions: ['date', 'eventName', 'customEvent:target', 'customEvent:transport', 'customEvent:error_category', 'customEvent:stage'],
      metrics: counts, events: [...runs, 'activated']},
    {sheet: '04_Pripojeni', title: 'Připojení — všechny verze',
      dimensions: ['date', 'eventName', 'customEvent:transport'], metrics: counts, events: connections},
    {sheet: '05_Vykon', title: 'Rychlost načtení — původní ready_time_ms',
      dimensions: ['date', 'customEvent:ready_speed', 'customEvent:app_version'], metrics: counts, events: ['editor_ready']},
    {sheet: '06_Rezimy', title: 'Používání režimů editoru',
      dimensions: ['date', 'eventName', 'customEvent:editor_mode', 'customEvent:from_editor_mode', 'customEvent:to_editor_mode'],
      metrics: counts, events: ['first_edit', 'mode_switch', 'activated']},
    {sheet: '07_Projekty', title: 'Typy projektů a příklady',
      dimensions: ['date', 'eventName', 'customEvent:project_type', 'customEvent:example_id'], metrics: counts, events: ['project_open', 'example_open']},
    {sheet: '08_Ukladani', title: 'Ukládání projektů',
      dimensions: ['date', 'customEvent:destination', 'customEvent:transport', 'customEvent:editor_mode'], metrics: counts, events: ['project_save']},
    {sheet: '09_Verze', title: 'Používané verze aplikace',
      dimensions: ['date', 'eventName', 'customEvent:app_version'], metrics: counts, events: ['editor_ready', 'activated', 'first_run_success']},
    {sheet: '10_Kvalita_dat', title: 'Audit historické aktivace', build: buildActivationAudit_},
    {sheet: '11_Cisty_souhrn', title: 'Denní souhrn — ESP IDE / schéma 2', build: () => buildDailySummary_(true)},
    {sheet: '12_Ciste_pripojeni', title: 'Připojení — ESP IDE / schéma 2', clean: true,
      dimensions: ['date', 'eventName', 'customEvent:transport', 'customEvent:stage', 'customEvent:error_category'], metrics: counts, events: connections},
    {sheet: '13_Ciste_spousteni', title: 'Spuštění — ESP IDE / schéma 2', clean: true,
      dimensions: ['date', 'eventName', 'customEvent:app_version', 'customEvent:target', 'customEvent:transport', 'customEvent:stage', 'customEvent:error_category'],
      metrics: counts, events: runs},
    {sheet: '14_Cisty_start', title: 'Čas startu — ESP IDE / schéma 2', clean: true,
      dimensions: ['date', 'customEvent:startup_type', 'customEvent:startup_sw_status', 'customEvent:app_version'],
      metrics: [...counts, 'averageCustomEvent:startup_total_ms', 'averageCustomEvent:startup_sw_ms'], events: ['editor_ready']},
    {sheet: '15_Cesta_dialogy', title: 'Volby v dialozích — ESP IDE / schéma 2', clean: true,
      dimensions: ['date', 'eventName', 'customEvent:transport', 'customEvent:choice'], metrics: counts,
      events: ['welcome_choice', 'run_connect_prompt', 'run_connect_choice', 'repl_diagnostic_shown', 'repl_diagnostic_choice']},
  ];
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const failures = [];
  reports.forEach((definition) => {
    let writing = false;
    try {
      // Fetch before writing: unavailable definitions/API must never turn old data into zeros.
      const values = definition.build ? definition.build() :
        fetchReport_(definition.dimensions, definition.metrics, definition.events, definition.clean);
      writing = true;
      writeReport_(spreadsheet, definition.sheet, definition.title, values);
    } catch (error) {
      const message = `${definition.sheet}: ${String(error.message || error)}`;
      failures.push(message);
      const sheet = spreadsheet.getSheetByName(definition.sheet) || spreadsheet.insertSheet(definition.sheet);
      sheet.getRange('A3').setValue((writing ? 'CHYBA ZÁPISU — list může být neúplný. ' :
        'CHYBA OBNOVENÍ — předchozí data a jejich čas ponechány. ') + message);
      console.error(message);
    }
  });
  spreadsheet.setSpreadsheetTimeZone(ESPIDE_GA4.timeZone);
  // Also fail the Apps Script execution so the trigger does not silently report success.
  if (failures.length) throw new Error(failures.join('\n'));
}

function buildDailySummary_(clean) {
  const rows = fetchReport_(['date', 'eventName'], ['eventCount', 'totalUsers'], ESPIDE_GA4.eventNames, clean);
  const byDate = new Map();
  rows.data.forEach(([date, event, eventCount, totalUsers]) => {
    if (!byDate.has(date)) byDate.set(date, {});
    byDate.get(date)[event] = {eventCount, totalUsers};
  });
  // Keep the first thirteen columns in their old positions; retire the invalid activation ratio.
  const header = ['datum', 'uživatelé editor_ready', 'uživatelé first_edit', 'uživatelé activated (historické)',
    'konverze activated / first_edit — nepoužívat', 'run_attempt', 'run_success', 'run_error',
    'podíl odeslaných spuštění / pokusy', 'connect_attempt', 'connect_success',
    'podíl připojení / pokusy', 'project_save', 'uživatelé first_run_success',
    'uživatelé run_attempt', 'uživatelé run_error', 'uživatelé connect_error',
    'connect_cancel', 'connect_error', 'pokusy bez výsledku ve dni (run)',
    'pokusy bez výsledku ve dni (connect)', 'stáří dat'];
  const data = [...byDate.keys()].sort().reverse().map((date) => {
    const day = byDate.get(date);
    const count = (name) => day[name]?.eventCount || 0;
    const users = (name) => day[name]?.totalUsers || 0;
    const ratio = (n, d) => d ? n / d : '';
    return [date, users('editor_ready'), users('first_edit'), users('activated'), '',
      count('run_attempt'), count('run_success'), count('run_error'), ratio(count('run_success'), count('run_attempt')),
      count('device_connect_attempt'), count('device_connect_success'), ratio(count('device_connect_success'), count('device_connect_attempt')),
      count('project_save'), users('first_run_success'), users('run_attempt'), users('run_error'), users('device_connect_error'),
      count('device_connect_cancel'), count('device_connect_error'),
      count('run_attempt') - count('run_success') - count('run_error'),
      count('device_connect_attempt') - count('device_connect_success') - count('device_connect_cancel') - count('device_connect_error'),
      dataAge_(date)];
  });
  return {header, data, percentColumns: [9, 12], note: rows.note +
    ' Počty uživatelů nejsou kohortní funnel. Rozdíl pokusů a výsledků může zahrnovat zavření stránky, půlnoc nebo zpoždění GA; historická schémata nemají všechny výsledky.'};
}

function buildActivationAudit_() {
  // Deliberately use existing definitions only: this audit works before schema 2 is registered.
  const report = fetchReport_(['date', 'customEvent:app_version', 'customEvent:target', 'customEvent:transport'],
    ['eventCount', 'totalUsers'], ['activated']);
  const missing = (value) => !value || value === '(not set)';
  return {header: [...report.header, 'kontrola kontextu'],
    data: report.data.map((row) => [...row, row.slice(1, 4).some(missing) ? 'neúplný kontext' : 'kontext vyplněn']),
    note: report.note + ' Neúplný kontext je příznak; sám neurčuje původ události. Zkontrolujte pravidla vytváření/úprav activated v GA4 a ostatní producenty.'};
}

function fetchReport_(dimensions, metrics, eventNames, clean) {
  const filters = [eventNameFilter_(eventNames)];
  if (clean) {
    filters.push(exactFilter_('customEvent:telemetry_source', 'espide_web'));
    filters.push(exactFilter_('customEvent:telemetry_schema', '2'));
  }
  const response = AnalyticsData.Properties.runReport({
    dateRanges: [{startDate: `${ESPIDE_GA4.lookbackDays}daysAgo`, endDate: 'yesterday'}],
    dimensions: dimensions.map((name) => ({name})), metrics: metrics.map((name) => ({name})),
    dimensionFilter: filters.length === 1 ? filters[0] : {andGroup: {expressions: filters}},
    orderBys: [{dimension: {dimensionName: 'date'}, desc: true}],
    limit: '100000', keepEmptyRows: false, returnPropertyQuota: true,
  }, `properties/${ESPIDE_GA4.propertyId}`);
  // Never silently publish a truncated report as complete.
  if ((response.rowCount || 0) > (response.rows || []).length) throw new Error('Výsledek přesahuje limit řádků; data nebyla přepsána.');
  const warnings = [];
  if (response.metadata?.dataLossFromOtherRow) warnings.push('GA uvádí agregaci do (other).');
  if (response.metadata?.subjectToThresholding) warnings.push('GA uvádí možné prahování dat.');
  if (response.metadata?.samplingMetadatas?.length) warnings.push('GA uvádí vzorkování dat.');
  return {
    header: [...(response.dimensionHeaders || []).map((item) => item.name), ...(response.metricHeaders || []).map((item) => item.name)],
    data: (response.rows || []).map((row) => [
      ...(row.dimensionValues || []).map((item) => item.value),
      ...(row.metricValues || []).map((item) => numericValue_(item.value)),
    ]),
    note: warnings.join(' '),
  };
}

function exactFilter_(fieldName, value) {
  return {filter: {fieldName, stringFilter: {matchType: 'EXACT', value, caseSensitive: true}}};
}

function eventNameFilter_(eventNames) {
  return {filter: {fieldName: 'eventName', inListFilter: {values: eventNames, caseSensitive: true}}};
}

function dataAge_(date) {
  // Calendar dates in the report timezone; UTC arithmetic avoids DST-length days.
  const today = Utilities.formatDate(new Date(), ESPIDE_GA4.timeZone, 'yyyyMMdd');
  const utc = (value) => Date.UTC(+value.slice(0, 4), +value.slice(4, 6) - 1, +value.slice(6, 8));
  const age = Math.round((utc(today) - utc(date)) / 86400000);
  return age <= 2 ? `D-${age}: předběžné` : `D-${age}: stabilnější, může se změnit`;
}

function writeReport_(spreadsheet, sheetName, title, report) {
  const sheet = spreadsheet.getSheetByName(sheetName) || spreadsheet.insertSheet(sheetName);
  if (sheet.getFilter()) sheet.getFilter().remove();
  sheet.clear();
  const generatedAt = Utilities.formatDate(new Date(), ESPIDE_GA4.timeZone, 'yyyy-MM-dd HH:mm:ss z');
  sheet.getRange('A1').setValue(title).setFontWeight('bold').setFontSize(14);
  sheet.getRange('A2').setValue(`Property ${ESPIDE_GA4.propertyId}; aktualizováno ${generatedAt}`);
  sheet.getRange('A3').setValue('D-1 a D-2 jsou předběžné; GA může později přepočítat i starší údaje. ' + (report.note || '') +
    (report.data.length ? '' : ' Dotaz uspěl bez řádků; nejde o chybu API.'));
  if (!report.header.length) return;
  sheet.getRange(5, 1, 1, report.header.length).setValues([report.header])
    .setFontWeight('bold').setBackground('#d9eaf7').setWrap(true);
  if (report.data.length) sheet.getRange(6, 1, report.data.length, report.header.length).setValues(report.data);
  (report.percentColumns || []).forEach((column) => {
    if (report.data.length) sheet.getRange(6, column, report.data.length, 1).setNumberFormat('0.0%');
  });
  sheet.setFrozenRows(5);
  sheet.getDataRange().createFilter();
  sheet.autoResizeColumns(1, report.header.length);
}

function numericValue_(value) {
  if (value === '' || value == null) return '';
  const number = Number(value);
  return Number.isFinite(number) ? number : value;
}
