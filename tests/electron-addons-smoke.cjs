'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { TOKEN_HEADER, shouldInjectToken, startLocalServer } = require('../electron/main/local-server');
const { installTrustedEmbedPolicy } = require('../electron/main/external-content');
const { installCatalogTransport } = require('../electron/main/catalog-transport');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'espide-addons-'));
app.setPath('userData', profile);
ipcMain.on('espide:legacy-storage-read', (event) => { event.returnValue = null; });
ipcMain.on('espide:legacy-storage-confirmed', () => {});
let server;
const watchdog = setTimeout(() => app.exit(1), 60000);
(async () => {
  await app.whenReady();
  server = await startLocalServer({ ideRoot: path.join(root, 'esp_ide_v2'), simulatorRoot: path.join(root, 'simulator_lite'), port: 0, token: 'addons-smoke' });
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.join(root, 'electron/preload/main-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  const url = server.origin + '/esp_ide_v2/index.html';
  win.webContents.session.webRequest.onBeforeSendHeaders({ urls: [server.origin + '/*'] }, (details, callback) => {
    const requestHeaders = { ...details.requestHeaders };
    if (shouldInjectToken(details, server.origin, url)) requestHeaders[TOKEN_HEADER] = 'addons-smoke';
    callback({ requestHeaders });
  });
  installTrustedEmbedPolicy(win.webContents.session, () => win.webContents.id);
  installCatalogTransport(win.webContents, server.origin);
  win.webContents.on('console-message', (_e, level, message) => { if (level >= 2) process.stderr.write(message + '\n'); });
  await win.loadURL(url);
  if (process.argv.includes('--cs')) await win.webContents.executeJavaScript("window.ESPIDE_ADDONS_CATALOG_URLS = { en: 'https://www.espide.eu/addons/index.php?embed=1', cs: 'https://www.espide.eu/addons/index.php?embed=1' }");
  await win.webContents.executeJavaScript(`(async () => {
    for (let i = 0; i < 200 && typeof openAddonsCatalogModal !== 'function'; i++) await new Promise(r => setTimeout(r, 50));
    openAddonsCatalogModal();
  })()`);
  let frame;
  for (let i = 0; i < 100; i++) {
    frame = win.webContents.mainFrame.frames.find(f => /espide.eu.*addons/.test(f.url));
    if (frame && await frame.executeJavaScript("!!document.querySelector('button[data-install]') && !!window.__espideCatalogStorageRelay")) break;
    await new Promise(r => setTimeout(r, 200));
  }
  assert.ok(frame, 'Catalog iframe loaded');
  console.log('CATALOG', await frame.executeJavaScript("({ relay: window.__espideCatalogStorageRelay, url: location.href, title: document.title, buttons: document.querySelectorAll('button[data-install]').length })"));
  await frame.executeJavaScript("document.querySelector('button[data-install]').click()");
  await new Promise(r => setTimeout(r, 6000));
  console.log('BUTTON', await frame.executeJavaScript("document.querySelector('button[data-install]').textContent"));
  const installed = await win.webContents.executeJavaScript("Object.keys(JSON.parse(localStorage.getItem('extensions') || '{}'))");
  console.log('INSTALLED', installed);
  assert.ok(installed.length, 'Catalog click installs into IDE storage');
  const blocks = await win.webContents.executeJavaScript(`(() => {
    const records = JSON.parse(localStorage.getItem('extensions') || '{}');
    const types = Object.values(records).flatMap(record => Array.from(record.js.matchAll(/Blockly\\.Blocks\\[['\"]([^'\"]+)['\"]\\]/g), match => match[1]));
    return { types, registered: types.filter(type => !!Blockly.Blocks[type]) };
  })()`);
  console.log('BLOCKS', blocks);
  assert.ok(blocks.registered.length, 'Installed add-on blocks are registered in live Blockly');
  assert.equal(blocks.registered.length, blocks.types.length);
  await win.webContents.executeJavaScript("localStorage.setItem('extensions', '{}')");
  await frame.executeJavaScript("document.querySelector('button[data-install]').click()");
  await new Promise(r => setTimeout(r, 4000));
  const reinstalled = await win.webContents.executeJavaScript("Object.keys(JSON.parse(localStorage.getItem('extensions') || '{}'))");
  assert.deepEqual(reinstalled, installed, 'Reinstall relays an identical catalog record');
  win.destroy();
})().then(async () => { clearTimeout(watchdog); if (server) await server.close(); app.exit(0); }).catch(error => { console.error(error); app.exit(1); });
process.once('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {} });
