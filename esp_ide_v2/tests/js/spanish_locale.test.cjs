'use strict';
const sourceDir = require('node:path').resolve(__dirname, '../../js');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const root = path.resolve(sourceDir, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function flatten(object, prefix = '') {
  return Object.fromEntries(Object.entries(object).flatMap(([key, value]) =>
    typeof value === 'object' ? Object.entries(flatten(value, `${prefix}${key}.`)) : [[prefix + key, value]]));
}
function blockly(lang) {
  const context = { Blockly: { Msg: {} } };
  vm.runInNewContext(read(`js/${lang}.js`), context);
  return context.Blockly.Msg;
}
// Reordering placeholders is necessary in Spanish; deleting or duplicating one is not.
const tokens = value => (value.match(/%\d+|%\{[^}]+\}|\{\w+\}/g) || []).sort();

test('Spanish covers every UI and Blockly key and preserves interpolation tokens', () => {
  for (const kind of ['ui', 'blockly']) {
    const packs = ['cs', 'en', 'de', 'es'].map(lang => kind === 'ui'
      ? flatten(JSON.parse(read(`i18n/${lang}.json`))) : blockly(lang));
    const es = packs.at(-1);
    for (const reference of packs.slice(0, -1)) {
      assert.deepEqual(Object.keys(es).sort(), Object.keys(reference).sort(), `${kind}: key parity`);
    }
    for (const [key, value] of Object.entries(packs[1])) {
      assert.equal(typeof es[key], 'string', key);
      assert.deepEqual(tokens(es[key]), tokens(value), `${kind}: ${key}`);
      if (value.trim()) assert.ok(es[key].trim(), `${kind}: empty ${key}`);
    }
  }
});

test('Spanish preserves technical paths, separators, escapes and explicit line breaks', () => {
  const en = flatten(JSON.parse(read('i18n/en.json')));
  const es = flatten(JSON.parse(read('i18n/es.json')));
  const markers = value => (value.match(/<!toolbox!>|<\/?xml>|ESPIDE_EXTENSIONS_(?:BEGIN|END)|\/(?:backup\.blk\.gz|cfg\/ble_name\.cfg)|\\+x04|\n/g) || []).sort();
  for (const key of Object.keys(en)) assert.deepEqual(markers(es[key]), markers(en[key]), key);
  const blocks = blockly('es');
  for (const key of Object.keys(blocks).filter(key => /_HUE$/.test(key))) {
    assert.equal(blocks[key], blockly('en')[key], `Do not change category colour ${key}`);
  }
});

test('Spanish disambiguates directions, colour components and the Z axis', () => {
  const es = blockly('es');
  assert.equal(es.MPY_GET_JOY_STATE_OPTION_RIGHT, 'a la derecha');
  assert.equal(es.MPY_GET_JOY_STATE_OPTION_LEFT, 'a la izquierda');
  assert.equal(es.MPY_GET_JOY_AXIS_OPTION_A_REAL_VIRTUAL_JOYSTICK, 'Joystick virtual derecho');
  assert.equal(es.MPY_TCS34725_RGB_LABEL_FOLDERS, 'componente');
  for (const key of Object.keys(es).filter(key => /_OPTION_FROM$/.test(key))) assert.equal(es[key], 'Z', key);
  assert.match(es.TEXT_CHANGECASE_TOOLTIP, /mayúsculas y minúsculas/);
  assert.match(es.MPY_DISPLAY_DESIGNER_ALIGN_RIGHT, /derecha/);
});

test('English meaning corrections retain Czech colour, axis and timer semantics', () => {
  const en = blockly('en');
  const cs = blockly('cs');
  assert.equal(en.MPY_TCS34725_RGB_LABEL_FOLDERS, 'component');
  assert.equal(cs.MPY_TCS34725_RGB_LABEL_FOLDERS, 'složky');
  for (const key of Object.keys(en).filter(key => /_OPTION_FROM$/.test(key))) {
    assert.equal(cs[key], 'Z', key);
    assert.equal(en[key], cs[key], key);
  }
  assert.equal(en.MPY_TIMER_OPTION_EVERYONE, 'every');
  assert.equal(en.MPY_TIMER_OPTION_JUST_ONCE_IN_A_WHILE, 'once after');
  assert.match(en.MPY_ESP_BIT_GYRO_ACC_ANGLE_TOOLTIP, /angular velocity.*gyroscope/);
});

test('real Blockly dropdowns keep axis, joystick, text and timer values across languages', () => {
  const Blockly = require('../../js/blockly_compressed.js');
  vm.runInNewContext(read('js/en.js'), { Blockly });
  require('../../js/blocks_compressed.js');
  require('../../js/python_compressed.js');
  const generated = [];
  // Headless workspaces need no DOM when UI create/delete events are disabled.
  Blockly.Events.disable();
  try {
    for (const language of ['cs', 'en', 'es']) {
      vm.runInNewContext(read(`js/${language}.js`), { Blockly });
      const workspace = new Blockly.Workspace();
      try {
        const gyro = workspace.newBlock('mpu6050_get_angle');
        gyro.setFieldValue('2', 'axis');
        assert.equal(gyro.getField('axis').getText(), 'Z', language);
        const joystick = workspace.newBlock('get_joy_state');
        assert.equal(joystick.getFieldValue('joy_name'), '10', language);
        const trim = workspace.newBlock('text_trim');
        trim.setFieldValue('RIGHT', 'MODE');
        assert.equal(trim.getFieldValue('MODE'), 'RIGHT', language);
        const timer = workspace.newBlock('timer');
        timer.setFieldValue('ONE_SHOT', 'MODE');
        assert.equal(timer.getFieldValue('MODE'), 'ONE_SHOT', language);
        const colour = workspace.newBlock('tcs34725_rgb');
        assert.equal(colour.getFieldValue('col'), '0', language);
        generated.push(Blockly.Python.workspaceToCode(workspace));
      } finally {
        workspace.dispose();
      }
    }
    assert.equal(generated[1], generated[0], 'English repairs must preserve generated Python');
    assert.equal(generated[2], generated[0], 'Spanish labels must preserve generated Python');
  } finally {
    Blockly.Events.enable();
  }
});

test('Spanish regional variants work at bootstrap and on later language changes', () => {
  const html = read('index.html');
  const bootstrap = html.slice(html.indexOf('function detectBootstrapBlocklyLanguage()'), html.indexOf('window.ESPIDE_BOOTSTRAP_BLOCKLY_LANGUAGE ='));
  const normalizer = html.slice(html.indexOf('function normalizeLanguage(lang)'), html.indexOf('// Small localization helper'));
  const context = {
    URL, I18N_DEFAULT: 'en',
    window: { location: { href: 'http://localhost/?lang=es-MX' } },
    localStorage: { getItem: () => JSON.stringify({ language: 'es-ES' }) }
  };
  vm.createContext(context);
  vm.runInContext(bootstrap + normalizer, context);
  assert.equal(context.detectBootstrapBlocklyLanguage(), 'es');
  context.window.location.href = 'http://localhost/';
  assert.equal(context.detectBootstrapBlocklyLanguage(), 'es');
  for (const lang of ['es', 'es-ES', 'es-MX', 'ES_ar']) assert.equal(context.normalizeLanguage(lang), 'es');
  assert.equal(context.normalizeLanguage('de-DE'), 'de');
  assert.equal(context.normalizeLanguage('cs-CZ'), 'cs');
  assert.equal(context.normalizeLanguage('en-US'), 'en');
  assert.equal(context.normalizeLanguage('unknown'), 'en');
  assert.match(html, /<option value="es" data-i18n="app.languageOptionEs">/);
});

test('Spanish startup fallback matches its JSON and every locale entry point is precached', () => {
  const html = read('index.html');
  const start = html.indexOf('const I18N_INLINE_FALLBACKS =');
  const end = html.indexOf('// JSON pack path', start);
  const inline = vm.runInNewContext(html.slice(start, end) + '\nI18N_INLINE_FALLBACKS');
  const es = flatten(JSON.parse(read('i18n/es.json')));
  for (const [key, value] of Object.entries(inline.es)) assert.equal(value, es[key], key);
  const sw = read('sw.js');
  for (const file of ['i18n/es.json', 'js/es.js', 'img_editor_es.html']) {
    assert.ok(fs.existsSync(path.join(root, file)), file);
    assert.ok(sw.includes(`'${file}'`), `${file} missing in precache`);
  }
  const versioned = sw.slice(sw.indexOf('const VERSIONED_PRECACHE_PATHS'), sw.indexOf(']);', sw.indexOf('const VERSIONED_PRECACHE_PATHS')));
  for (const file of ['i18n/es.json', 'js/es.js']) assert.ok(versioned.includes(`'${file}'`));
  assert.match(read('img_editor_es.html'), /<html lang="es">/);
});
