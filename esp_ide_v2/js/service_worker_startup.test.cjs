"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const appRoot = path.join(__dirname, "..");
const indexSource = fs.readFileSync(path.join(appRoot, "index.html"), "utf8");
const workerSource = fs.readFileSync(path.join(appRoot, "sw.js"), "utf8");
const newMenuSource = fs.readFileSync(path.join(appRoot, "js", "new_menu.js"), "utf8");
const assetPackIndex = JSON.parse(fs.readFileSync(path.join(appRoot, "asset-packs.json"), "utf8"));

function createWorkerHarness({
  corruptPacks = new Set(),
  failedIndex = false,
  failedPacks = new Set(),
  failedOriginals = new Set(),
} = {}) {
  const handlers = new Map();
  const messages = [];
  const requests = [];
  const cachedUrls = [];
  const cachedResponses = new Map();
  const cache = {
    async match() { return undefined; },
    async put(url, response) {
      const key = typeof url === "string" ? url : url.url;
      cachedUrls.push(key);
      if (response) cachedResponses.set(key, response.clone());
    },
  };
  const self = {
    location: {href: "https://example.test/esp_ide_v2/sw.js?v=test-version"},
    registration: {scope: "https://example.test/esp_ide_v2/"},
    clients: {
      async matchAll() {
        return [{postMessage(message) { messages.push(message); }}];
      },
    },
    addEventListener(type, handler) { handlers.set(type, handler); },
    skipWaiting() {},
  };

  async function fetchMock(input) {
    const url = new URL(typeof input === "string" ? input : input.url);
    const relativePath = url.pathname.replace("/esp_ide_v2/", "");
    requests.push(relativePath);
    if (relativePath === "asset-packs.json") {
      if (failedIndex) return new Response("missing", {status: 404});
      return new Response(fs.readFileSync(path.join(appRoot, relativePath)), {
        headers: {"Content-Type": "application/json"},
      });
    }
    if (relativePath.endsWith(".pak")) {
      if (failedPacks.has(relativePath)) return new Response("missing", {status: 404});
      if (corruptPacks.has(relativePath)) return new Response("corrupt");
      return new Response(fs.readFileSync(path.join(appRoot, relativePath)));
    }
    if (failedOriginals.has(relativePath)) return new Response("missing", {status: 404});
    return new Response("ok");
  }

  vm.runInNewContext(workerSource, {
    AbortController,
    ArrayBuffer,
    DataView,
    Headers,
    Request,
    Response,
    TextDecoder,
    URL,
    Uint8Array,
    caches: {
      async open() { return cache; },
      async keys() { return []; },
      async delete() { return true; },
    },
    console,
    crypto: webcrypto,
    fetch: fetchMock,
    location: new URL(self.location.href),
    self,
    setTimeout,
    clearTimeout,
  });

  return { handlers, messages, requests, cachedUrls, cachedResponses };
}

async function runInstall(harness) {
  let installPromise;
  harness.handlers.get("install")({waitUntil(value) { installPromise = value; }});
  await installPromise;
}

test("service-worker startup timeouts cover the 45 second precache", () => {
  assert.match(workerSource, /PRECACHE_TIMEOUT_MS = 45000/);
  assert.match(indexSource, /SW_INSTALL_TIMEOUT_MS = 45000/);
  assert.match(indexSource, /SW_STARTUP_TIMEOUT_MS = 50000/);
  assert.doesNotMatch(indexSource, /Math\.min\(25000, remainingStartupTime/);
});

test("precache publishes versioned percentage-only progress", () => {
  assert.match(workerSource, /type: 'PRECACHE_PROGRESS'/);
  assert.match(workerSource, /appVersion: APP_VERSION/);
  assert.match(workerSource, /Math\.floor\(completedUrls\.size \* 100 \/ totalAssets\)/);
  assert.match(indexSource, /data\.appVersion !== APP_VERSION/);
  assert.match(indexSource, /loading\.updatingProgress/);
  assert.match(indexSource, /const fallbackPack = I18N_INLINE_FALLBACKS/);
  assert.doesNotMatch(indexSource, /\{completed\}|\{total\}|\{remaining\}/);
});

test("first visit defaults to English and startup fallbacks match language packs", () => {
  const bootstrapSource = indexSource.match(
    /function detectBootstrapBlocklyLanguage\(\) \{[\s\S]*?window\.ESPIDE_BOOTSTRAP_BLOCKLY_LANGUAGE/
  );
  assert.ok(bootstrapSource, "bootstrap language detector is missing");
  assert.match(bootstrapSource[0], /if \(!candidate\) candidate = "en"/);
  assert.doesNotMatch(bootstrapSource[0], /navigator\.(?:language|userLanguage)/);
  assert.match(
    indexSource,
    /return normalizeLanguage\(getLanguageParam\(\) \|\| getStoredLanguage\(\) \|\| I18N_DEFAULT\)/
  );
  assert.match(indexSource, /if \(!window\.__loadingTextLocked\) setLoadingText\('loading\.startup'\)/);

  const inlineSource = indexSource.match(
    /const I18N_INLINE_FALLBACKS = (\{[\s\S]*?\n    \});/
  );
  assert.ok(inlineSource, "inline startup fallbacks are missing");
  const inlineFallbacks = vm.runInNewContext(`(${inlineSource[1]})`);
  const keys = [
    "loading.startup",
    "loading.updating",
    "loading.updatingProgress",
    "share.loadTitle",
  ];

  for (const lang of ["cs", "en", "de"]) {
    const languagePack = JSON.parse(
      fs.readFileSync(path.join(appRoot, "i18n", `${lang}.json`), "utf8")
    );
    for (const key of keys) {
      const expected = key.split(".").reduce((value, part) => value?.[part], languagePack);
      assert.equal(inlineFallbacks[lang][key], expected, `${lang}:${key}`);
    }
  }
});

test("precache progress runs monotonically from zero to one hundred", async () => {
  const harness = createWorkerHarness();
  await runInstall(harness);

  const percentages = harness.messages.map(message => message.percent);
  assert.equal(percentages[0], 0);
  assert.equal(percentages.at(-1), 100);
  assert.ok(percentages.every((value, index) =>
    Number.isInteger(value) && value >= 0 && value <= 100 &&
    (index === 0 || value > percentages[index - 1])));
  assert.ok(harness.messages.every(message =>
    message.type === "PRECACHE_PROGRESS" &&
    message.appVersion === "test-version" &&
    Object.keys(message).sort().join(",") === "appVersion,percent,type"));

  assert.ok(harness.requests.includes("media.pak"));
  assert.ok(harness.requests.includes("display_designer.pak"));
  for (const pack of assetPackIndex.packs) {
    assert.ok(pack.files.every(file => !harness.requests.includes(file.path)));
  }

  const mediaResponse = harness.cachedResponses.get(
    "https://example.test/esp_ide_v2/media/1x1.gif"
  );
  const fontResponse = harness.cachedResponses.get(
    "https://example.test/esp_ide_v2/js/display_designer/default_fonts/7_Seg_33x19.mfnt"
  );
  assert.equal(mediaResponse.headers.get("content-type"), "image/gif");
  assert.equal(fontResponse.headers.get("content-type"), "application/octet-stream");
  assert.equal(
    (await mediaResponse.arrayBuffer()).byteLength,
    fs.statSync(path.join(appRoot, "media", "1x1.gif")).size
  );
  assert.equal(
    (await fontResponse.arrayBuffer()).byteLength,
    fs.statSync(path.join(appRoot, "js", "display_designer", "default_fonts", "7_Seg_33x19.mfnt")).size
  );
});

test("new menu waits for startup assets and still initializes after a failure", () => {
  assert.match(indexSource, /window\.__espideSwStartupReady = Promise\.resolve\(\)/);
  assert.match(indexSource, /if \(!isElectron\) \{\s+if \('serviceWorker' in navigator\)/);
  assert.match(
    newMenuSource,
    /Promise\.resolve\(window\.__espideSwStartupReady\)\.then\(init, init\)/
  );
  assert.match(newMenuSource, /setTimeout\(function \(\) \{[\s\S]*?__espideSwStartupReady[\s\S]*?\}, 250\)/);
  assert.doesNotMatch(newMenuSource, /setTimeout\(init, 250\)/);
});

test("missing asset pack falls back to every original file", async () => {
  const harness = createWorkerHarness({failedPacks: new Set(["media.pak"])});
  await runInstall(harness);

  const mediaPack = assetPackIndex.packs.find(pack => pack.path === "media.pak");
  assert.ok(mediaPack.files.every(file => harness.requests.includes(file.path)));
  assert.ok(harness.cachedUrls.some(url => url.includes(".precache-complete")));
});

test("corrupt asset pack also falls back to every original file", async () => {
  const harness = createWorkerHarness({corruptPacks: new Set(["display_designer.pak"])});
  await runInstall(harness);

  const displayPack = assetPackIndex.packs.find(pack => pack.path === "display_designer.pak");
  assert.ok(displayPack.files.every(file => harness.requests.includes(file.path)));
  assert.ok(harness.cachedUrls.some(url => url.includes(".precache-complete")));
});

test("missing asset-pack index falls back to all generated original URLs", async () => {
  const harness = createWorkerHarness({failedIndex: true});
  await runInstall(harness);

  for (const pack of assetPackIndex.packs) {
    assert.ok(pack.files.every(file => harness.requests.includes(file.path)));
    assert.ok(!harness.requests.includes(pack.path));
  }
  assert.ok(harness.cachedUrls.some(url => url.includes(".precache-complete")));
});

test("new service worker installation fails safely when pack and original both fail", async () => {
  const mediaPack = assetPackIndex.packs.find(pack => pack.path === "media.pak");
  const missingOriginal = mediaPack.files[0].path;
  const harness = createWorkerHarness({
    failedPacks: new Set(["media.pak"]),
    failedOriginals: new Set([missingOriginal]),
  });

  await assert.rejects(runInstall(harness), /Precache failed/);
  assert.ok(!harness.cachedUrls.some(url => url.includes(".precache-complete")));
});
