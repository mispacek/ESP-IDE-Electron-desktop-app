const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'js/new_menu.js'), 'utf8');
const definition = source.match(/function iconSrc\(name\) \{[\s\S]*?\n  \}/)[0];
test('starter icon uses English artwork without changing unrelated icon paths', () => {
  for (const language of ['cs', 'en']) {
    const icon = vm.runInNewContext('(' + definition + ')', {
      window: {__espideI18n: {language}}, document: {documentElement: {lang: language}}
    });
    assert.equal(icon('item_auto_start_blocks'), 'media/new_menu/item_auto_start_blocks' + (language === 'en' ? '_en' : '') + '.png');
    assert.equal(icon('menu_project'), 'media/new_menu/menu_project.png');
  }
  const image = fs.readFileSync(path.join(root, 'media/new_menu/item_auto_start_blocks_en.png'));
  assert.equal(image.toString('ascii', 1, 4), 'PNG');
  assert.equal(image.readUInt32BE(16), 84);
  assert.equal(image.readUInt32BE(20), 84);
});
