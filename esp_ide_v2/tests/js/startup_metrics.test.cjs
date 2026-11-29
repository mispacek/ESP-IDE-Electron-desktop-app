"use strict";
const sourceDir = require('node:path').resolve(__dirname, '../../js');

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(sourceDir, "..", "index.html"), "utf8");
const version = html.match(/const APP_VERSION = "([^"]+)"/)[1];
const key = "espide-startup-update";
const metricsSource = html.slice(html.indexOf("// STARTUP_METRICS_BEGIN"), html.indexOf("// STARTUP_METRICS_END"));
const swSource = html.slice(html.indexOf("    // Register service worker in the web build."),
  html.indexOf("    // Disable unsupported buttons in Electron."));
const telemetrySource = html.match(/<!-- Lightweight product telemetry[^]*?<script>([^]*?)<\/script>/)[1];

function fixture({origin = 1000000, navigation = "navigate", store = new Map(), blockedStorage = false,
  controllerVersion = null, registeredVersion = controllerVersion, electron = false,
  supported = true, registrationFails = false, registrationHangs = false} = {}) {
  let now = 200;
  const calls = [], timers = new Map();
  let timerId = 0;
  const worker = value => value ? {
    state: "activated", scriptURL: `https://example.test/esp_ide_v2/sw.js?v=${value}`,
    postMessage(message) { assert.fail(`unexpected version probe: ${message}`); }
  } : null;
  const serializable = value => JSON.parse(JSON.stringify(value));
  const sessionStorage = {
    getItem(name) { if (blockedStorage) throw new Error("blocked"); return store.get(name) || null; },
    removeItem(name) { if (blockedStorage) throw new Error("blocked"); store.delete(name); },
    setItem(name, value) { if (blockedStorage) throw new Error("blocked"); store.set(name, value); }
  };
  const registration = {active: worker(registeredVersion), async update() { calls.push("update"); }};
  const serviceWorker = {
    controller: worker(controllerVersion),
    addEventListener() {},
    async register() {
      calls.push("register"); now += 20;
      if (registrationFails) throw new Error("registration failed");
      if (registrationHangs) return new Promise(() => {});
      return registration;
    }
  };
  registration.waiting = {
    state: "installed", scriptURL: `https://example.test/esp_ide_v2/sw.js?v=${version}`,
    postMessage(message) {
      assert.equal(message, "skipWaiting"); calls.push("activate"); now += 100;
      registration.active = worker(version); serviceWorker.controller = registration.active;
      registration.waiting = null;
    }
  };
  const context = vm.createContext({
    APP_VERSION: version, SW_STARTUP_TIMEOUT_MS: 50000, SW_INSTALL_TIMEOUT_MS: 45000,
    isElectron: electron, navigator: supported ? {serviceWorker} : {}, URL, URLSearchParams,
    Date: class extends Date { static now() { return origin + now; } },
    performance: {timeOrigin: origin, now: () => now, getEntriesByType: () => [{type: navigation}]},
    sessionStorage, getAppBasePath: () => "/esp_ide_v2/",
    resolveAppUrl: value => `https://example.test/esp_ide_v2/${value}`,
    setLoadingText() {}, console: {warn() {}},
    setTimeout(fn, ms) { const id = ++timerId; timers.set(id, {fn, ms}); return id; },
    clearTimeout(id) { timers.delete(id); },
    window: {location: {search: "", reload() { calls.push("reload"); }}}
  });
  vm.runInContext(metricsSource + "\nthis.metrics = startupMetrics;", context);
  return {context, store, calls, timers,
    setTime(value) { now = value; },
    runSw() { vm.runInContext(swSource, context); },
    snapshot() { return serializable(context.metrics.finish()); }
  };
}

test("first installation is measured without extra requests or worker probes", async () => {
  const f = fixture(); f.runSw();
  assert.equal(await f.context.window.__espideSwStartupReady, true);
  f.setTime(900);
  assert.deepEqual(f.snapshot(), {startup_type: "first_load", startup_total_ms: 900,
    startup_sw_ms: 120, startup_sw_status: "ready"});
  assert.deepEqual(f.calls, ["register", "activate"]);
  assert.equal(f.timers.size, 0);
});

for (const controllerVersion of [version, null]) {
  test(`same-version startup${controllerVersion ? "" : " without a controller (hard reload)"} uses the existing fast path`, async () => {
    const f = fixture({controllerVersion, registeredVersion: version}); f.runSw();
    assert.equal(await f.context.window.__espideSwStartupReady, true);
    assert.equal(f.snapshot().startup_type, "repeat_load");
    assert.equal(f.snapshot().startup_sw_ms, 20);
    assert.deepEqual(f.calls, ["register"]);
  });
}

test("update reload keeps total and SW time and is consumed only once", async () => {
  const f = fixture({controllerVersion: "old-version"}); f.runSw();
  for (let i = 0; i < 25; i++) await Promise.resolve();
  assert.deepEqual(f.calls, ["register", "activate", "reload"]);
  const continuation = JSON.parse(f.store.get(key));
  assert.equal(continuation.startedAt, 1000000);
  assert.equal(continuation.swMs, 120);

  const after = fixture({origin: 1000400, navigation: "reload", store: f.store, controllerVersion: version});
  assert.equal(after.store.has(key), false);
  after.runSw(); await after.context.window.__espideSwStartupReady;
  after.setTime(700);
  assert.deepEqual(after.snapshot(), {startup_type: "update", startup_total_ms: 1100,
    startup_sw_ms: 140, startup_sw_status: "ready"});
  const next = fixture({origin: 1002000, navigation: "reload", store: after.store, controllerVersion: version});
  next.runSw(); await next.context.window.__espideSwStartupReady;
  assert.equal(next.snapshot().startup_type, "repeat_load");
});

for (const [name, change, navigation] of [
  ["different app version", {version: "other"}, "reload"],
  ["different app path", {path: "/other/"}, "reload"],
  ["expired record", {savedAt: 1}, "reload"],
  ["future record", {savedAt: 9999999}, "reload"],
  ["invalid duration", {swMs: -1}, "reload"],
  ["ordinary navigation", {}, "navigate"]
]) {
  test(`continuation ignores ${name}`, () => {
    const previous = {version, path: "/esp_ide_v2/", startedAt: 999000, swMs: 50, savedAt: 1000000, ...change};
    const f = fixture({navigation, store: new Map([[key, JSON.stringify(previous)]])});
    f.context.metrics.setType("repeat_load");
    assert.equal(f.snapshot().startup_type, "repeat_load");
    assert.equal(f.snapshot().startup_total_ms, 200);
    assert.equal(f.store.has(key), false);
  });
}

test("corrupt or blocked session storage does not block startup", async () => {
  for (const blockedStorage of [false, true]) {
    const f = fixture({blockedStorage, store: new Map([[key, "not JSON"]]), controllerVersion: version});
    f.runSw(); await f.context.window.__espideSwStartupReady;
    assert.equal(f.snapshot().startup_type, "repeat_load");
  }
});

test("registration failure and timeout retain startup fallback", async () => {
  for (const registrationHangs of [false, true]) {
    const f = fixture({registrationFails: !registrationHangs, registrationHangs}); f.runSw();
    if (registrationHangs) {
      const timer = Array.from(f.timers.values()).find(value => value.ms === 50000);
      f.setTime(50200); timer.fn();
    }
    assert.equal(await f.context.window.__espideSwStartupReady, false);
    assert.equal(f.snapshot().startup_sw_status, "fallback");
  }
});

for (const [electron, supported, type] of [[true, true, "electron"], [false, false, "no_service_worker"]]) {
  test(`${type} startup does not register a worker`, () => {
    const f = fixture({electron, supported}); f.runSw();
    assert.equal(f.snapshot().startup_type, type);
    assert.equal(f.snapshot().startup_sw_status, "not_used");
    assert.deepEqual(f.calls, []);
  });
}

test("summary is stable and a cancelled reload leaves no stale continuation", () => {
  const f = fixture(); f.context.metrics.beginSw();
  f.context.metrics.beforeReload(); assert.ok(f.store.has(key));
  f.context.metrics.endSw(false);
  const first = f.snapshot(); f.setTime(5000);
  assert.deepEqual(f.snapshot(), first);
  assert.equal(f.store.has(key), false);
});

function loadTelemetry({optOut = false, electron = false} = {}) {
  const f = fixture();
  const c = f.context;
  c.window.espideEnvironment = {runtime: electron ? "electron" : "web"};
  c.localStorage = {getItem: () => JSON.stringify({analytics: !optOut})};
  const scripts = [];
  c.document = {createElement: () => ({}), head: {appendChild: value => scripts.push(value)}};
  vm.runInContext(telemetrySource, c);
  return {...f, scripts};
}

test("editor_ready carries startup metrics once while preserving ready_time_ms", () => {
  const f = loadTelemetry();
  f.context.metrics.setType("repeat_load");
  const report = f.snapshot();
  f.context.window.ESPIDE_TELEMETRY.markEditorReady({...report, private_data: "must not be sent"});
  f.context.window.ESPIDE_TELEMETRY.markEditorReady(report);
  const events = Array.from(f.context.window.dataLayer).filter(value => value[0] === "event");
  assert.equal(events.length, 1);
  assert.equal(events[0][1], "editor_ready");
  assert.equal(events[0][2].startup_type, "repeat_load");
  assert.equal(events[0][2].startup_total_ms, 200);
  assert.equal(events[0][2].ready_time_ms, 200);
  assert.equal(events[0][2].ready_speed, "under_3s");
  assert.equal(events[0][2].private_data, undefined);
  assert.equal(f.scripts.length, 1);
});

for (const options of [{optOut: true}, {electron: true}]) {
  test(`local metrics remain available without analytics (${JSON.stringify(options)})`, () => {
    const f = loadTelemetry(options);
    assert.equal(f.context.window.ESPIDE_TELEMETRY, undefined);
    assert.equal(f.scripts.length, 0);
    assert.equal(f.snapshot().startup_total_ms, 200);
  });
}
