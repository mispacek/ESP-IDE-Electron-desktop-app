'use strict';

const { isTrustedRemoteUrl } = require('./external-content');

function isCatalogUrl(value) {
  try {
    const url = new URL(value);
    return isTrustedRemoteUrl(value) && /^\/(?:en\/)?addons\/(?:index\.php)?$/.test(url.pathname)
      && url.searchParams.get('transport') === 'postmessage';
  } catch (_) { return false; }
}

// Older catalogs install into their own origin's storage and send only the
// metadata ID, which need not match the .newblk filename. Relay the exact record
// through the existing IDE payload API instead of guessing a download URL.
function relayCatalogStorage(targetOrigin) {
  if (window.__espideCatalogStorageRelay) return;
  window.__espideCatalogStorageRelay = true;
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const previous = key === 'extensions' && this === window.localStorage ? this.getItem(key) : null;
    const result = original.apply(this, arguments);
    if (key === 'extensions' && this === window.localStorage) {
      try {
        const before = JSON.parse(previous || '{}');
        const after = JSON.parse(String(value));
        const changed = Object.entries(after)
          .filter(([name, record]) => JSON.stringify(before[name]) !== JSON.stringify(record));
        // Reinstalling can write an identical catalog record after the user
        // removed it from the separate IDE storage.
        const extensions = (changed.length ? changed : Object.entries(after))
          .map(([name, record]) => ({ ...record, name }));
        if (extensions.length) window.parent.postMessage({ type: 'espide.install.payload', payload: { extensions } }, targetOrigin);
      } catch (error) { console.warn('Electron catalog transport failed:', error); }
    }
    return result;
  };
}

function installCatalogTransport(webContents, appOrigin) {
  webContents.on('did-frame-finish-load', (_event, isMainFrame, processId, routingId) => {
    if (isMainFrame) return;
    const { webFrameMain } = require('electron');
    const frame = webFrameMain.fromId(processId, routingId);
    if (!frame || frame.parent !== webContents.mainFrame || !isCatalogUrl(frame.url)) return;
    if (new URL(webContents.mainFrame.url).origin !== appOrigin) return;
    frame.executeJavaScript(`(${relayCatalogStorage.toString()})(${JSON.stringify(appOrigin)})`)
      .catch(error => console.warn('Electron catalog transport unavailable:', error));
  });
}

module.exports = { installCatalogTransport, isCatalogUrl, relayCatalogStorage };
