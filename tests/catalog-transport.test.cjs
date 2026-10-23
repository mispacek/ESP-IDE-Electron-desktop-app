'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { isCatalogUrl, relayCatalogStorage } = require('../electron/main/catalog-transport');

test('relay is limited to trusted catalogs requesting postmessage transport', () => {
  assert.equal(isCatalogUrl('https://www.espide.eu/en/addons/?transport=postmessage'), true);
  assert.equal(isCatalogUrl('https://espide.eu/addons/index.php?transport=postmessage'), true);
  for (const url of ['https://evil.example/addons/?transport=postmessage', 'https://espide.eu/other/?transport=postmessage', 'https://espide.eu/addons/', 'http://espide.eu/addons/?transport=postmessage']) assert.equal(isCatalogUrl(url), false);
});

test('legacy storage relay transfers actual IDs, record metadata and repeated installs', () => {
  class Storage {
    constructor() { this.values = new Map(); }
    getItem(key) { return this.values.get(key) || null; }
    setItem(key, value) { this.values.set(key, String(value)); }
  }
  const messages = [];
  const storage = new Storage();
  const window = { localStorage: storage, parent: { postMessage: (data, origin) => messages.push({ data, origin }) } };
  const context = vm.createContext({ Storage, window, console });
  vm.runInContext(`(${relayCatalogStorage.toString()})('http://127.0.0.1:48765')`, context);
  storage.setItem('unrelated', 'settings');
  const record = { js: 'blocks', xml: '<category/>', enabled: true, version: '1.2', pin_defaults: { sda: 21 } };
  const raw = JSON.stringify({ aht20_sensor: record });
  storage.setItem('extensions', raw);
  storage.setItem('extensions', raw);
  assert.equal(messages.length, 2);
  for (const message of messages) {
    assert.equal(message.origin, 'http://127.0.0.1:48765');
    assert.deepEqual(JSON.parse(JSON.stringify(message.data)), { type: 'espide.install.payload', payload: { extensions: [{ ...record, name: 'aht20_sensor' }] } });
  }
  assert.equal(storage.getItem('extensions'), raw);
});
