"use strict";
const sourceDir = require('node:path').resolve(__dirname, '../../js');

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appRoot = path.resolve(sourceDir, "..");

for (const mode of ['text', 'blocks']) for (const textReady of [true, false]) {
  test(`terminal splitter batches updates and resizes only the active workspace (${mode}, text ready: ${textReady})`, () => {
    const html = fs.readFileSync(path.join(appRoot, 'index.html'), 'utf8');
    const start = html.indexOf('// Create the split layout for editor and terminal.');
    const end = html.indexOf('\n        var size = calculate_size(self);', html.indexOf("Split(['#editor_div'", start));
    assert.ok(start >= 0 && end > start);
    const activeStart = html.indexOf('function resizeActiveWorkspace(');
    const activeEnd = html.indexOf('let simulatorLayoutResizeFrame', activeStart);
    assert.ok(activeStart >= 0 && activeEnd > activeStart);
    let split, containerHeight = 400, renderedHeight = 400, previews = 0, blockLayouts = 0, frameId = 0;
    const terminalSizes = [], events = [], textResizes = [], frames = new Map();
    const context = vm.createContext({
      self: {},
      projectMode: mode,
      calculate_size: () => [100, Math.floor((800 - containerHeight) / 16)],
      term: {resize: (...size) => terminalSizes.push(size)},
      editor: {renderer: {updateFontSize() {}}, resize() { previews++; }},
      aceText: textReady ? {resize(force) { renderedHeight = containerHeight; textResizes.push(force); }} : null,
      onresize() { blockLayouts++; },
      window: {dispatchEvent: event => events.push(event.type)},
      CustomEvent: class { constructor(type) { this.type = type; } },
      requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
      cancelAnimationFrame(id) { frames.delete(id); },
      Split(elements, options) { split = options; }
    });
    vm.runInContext(html.slice(activeStart, activeEnd) + html.slice(start, end), context);
    for (const height of [160, 700, 90, 480]) {
      containerHeight = height;
      const before = terminalSizes.length;
      for (let move = 0; move < 100; move++) split.onDrag();
      assert.equal(terminalSizes.length, before, 'pointer events must not run synchronous layout work');
      assert.equal(frames.size, 1, 'coalesce the whole pointer burst into one frame');
      const callback = [...frames.values()][0]; frames.clear(); callback();
      assert.equal(terminalSizes.length, before + 1);
      if (mode === 'text' && textReady) assert.equal(renderedHeight, containerHeight);
      assert.deepEqual(terminalSizes.at(-1), [100, Math.floor((800 - height) / 16)]);
    }
    assert.ok(textResizes.every(force => force === false), 'do not force full Ace renders while dragging');
    split.onDrag(); containerHeight = 240; split.onDragEnd();
    assert.equal(frames.size, 0, 'release must cancel the stale queued resize');
    assert.deepEqual(terminalSizes.at(-1), [100, 35]);
    assert.equal(previews, 0, 'never resize the hidden legacy preview');
    if (mode === 'text') {
      assert.equal(blockLayouts, 0, 'text dragging must not lay out hidden Blockly blocks');
      if (textReady) { assert.equal(renderedHeight, 240); assert.equal(textResizes.at(-1), true); }
    } else {
      assert.equal(blockLayouts, 5);
      assert.equal(textResizes.length, 0);
    }
    assert.equal(events.length, 5);
    assert.ok(events.every(type => type === 'espide-workspace-resized'));
  });
}

test("loads the initial Blockly locale between core and block definitions", () => {
  const html = fs.readFileSync(path.join(appRoot, "index.html"), "utf8");
  const core = html.indexOf('writeVersionedScript("js/blockly_compressed.js"');
  const locale = html.indexOf(
      '"js/" + window.ESPIDE_BOOTSTRAP_BLOCKLY_LANGUAGE + ".js"');
  const blocks = html.indexOf('writeVersionedScript("js/blocks_compressed.js"');

  assert.ok(core >= 0 && locale >= 0 && blocks >= 0);
  assert.ok(core < locale && locale < blocks,
      "Blockly.Msg must be populated before stock blocks validate BKY references");
  assert.match(html, /let currentBlocklyLanguage\s*=\s*\n?\s*window\.ESPIDE_BOOTSTRAP_BLOCKLY_LANGUAGE/);
});

test("every stock BKY reference exists in each bundled locale", () => {
  const blocks = fs.readFileSync(
      path.join(appRoot, "js/blocks_compressed.js"), "utf8");
  const references = new Set(
      Array.from(blocks.matchAll(/%\{BKY_([A-Z0-9_]+)\}/g), match => match[1]));

  for (const language of ["cs", "en", "de", "es"]) {
    const source = fs.readFileSync(
        path.join(appRoot, `js/${language}.js`), "utf8");
    const defined = new Set(
        Array.from(source.matchAll(/Blockly\.Msg\["([A-Z0-9_]+)"\]/g),
            match => match[1]));
    const missing = Array.from(references).filter(key => !defined.has(key));
    assert.deepEqual(missing, [], `${language}.js is missing Blockly messages`);
  }
});

test("first-run welcome is localized, one-shot and uses the existing example loader", () => {
  const html = fs.readFileSync(path.join(appRoot, "index.html"), "utf8");
  const menu = fs.readFileSync(path.join(appRoot, "js/new_menu.js"), "utf8");
  const css = fs.readFileSync(path.join(appRoot, "css/new_menu.css"), "utf8");

  assert.match(html, /['"]welcome_choice['"]/);
  assert.match(html, /['"]choice['"]/);
  const readyHook = html.indexOf("window.ESPIDE_TELEMETRY?.markEditorReady(startupReport)");
  const welcomeHook = html.indexOf("window.nmShowWelcomeIfNeeded?.()");
  assert.ok(readyHook >= 0 && welcomeHook > readyHook,
      "welcome must open only after the editor is ready");

  assert.match(menu, /WELCOME_SEEN_KEY\s*=\s*['"]welcomeSeen['"]/);
  assert.match(menu, /writeSettings\(\{ \[WELCOME_SEEN_KEY\]: true \}\)/);
  assert.match(menu, /track\(['"]welcome_choice['"], \{ choice: choice \}\)/);
  assert.match(menu, /\{ id: ['"]basic['"], file: ['"]Basic\/01\.blk['"] \}/);
  assert.match(menu, /\{ id: ['"]advanced['"], file: ['"]Games\/03\.blk['"] \}/);
  assert.match(menu, /\{ id: ['"]empty['"], file: ['"]['"] \}/);
  assert.match(menu, /allowOutsideClick:\s*true/);
  assert.match(menu, /allowEscapeKey:\s*true/);
  assert.match(menu, /loadExampleProject\(selectedFile\)/);
  assert.match(menu, /previewPath\s*=\s*['"]media\/welcome\/['"]\s*\+\s*choice\.id\s*\+\s*['"]\.png['"]/);
  assert.match(menu, /window\.insertStarterProgramBlocks\(\)/);
  assert.match(html, /window\.insertStarterProgramBlocks\s*=\s*insertStarterProgramBlocks/);
  assert.match(menu, /if\s*\(!wasPreviouslySeen\)[\s\S]*?welcome_choice/,
      "manually reopening the welcome screen must not duplicate first-run telemetry");
  assert.match(css, /\.nm-welcome-preview[\s\S]*aspect-ratio:\s*16\s*\/\s*9/);
  const previewRule = css.match(/\.nm-welcome-preview\s*\{([\s\S]*?)\}/);
  assert.ok(previewRule && !previewRule[1].includes("linear-gradient"),
      "welcome preview background must stay flat");
  assert.match(css, /\.nm-welcome-popup \.swal2-close:focus[\s\S]*?var\(--ui-border\)/);
  for (const token of ["--dialog-bg", "--ui-text", "--ui-border", "--ui-bg-elevated"]) {
    assert.ok(css.includes(`var(${token})`), `welcome CSS must reuse ${token}`);
  }

  for (const choice of ["basic", "advanced", "empty"]) {
    const imagePath = path.join(appRoot, `media/welcome/${choice}.png`);
    const png = fs.readFileSync(imagePath);
    assert.equal(png.toString("ascii", 1, 4), "PNG", `${choice}.png must be a PNG`);
    assert.equal(png.readUInt32BE(16), 640, `${choice}.png must be 640 px wide`);
    assert.equal(png.readUInt32BE(20), 360, `${choice}.png must be 360 px high`);
  }

  const screenshotItem = menu.indexOf("'newMenu.screenshot'");
  const welcomeItem = menu.indexOf("'newMenu.welcome'", screenshotItem);
  assert.ok(screenshotItem >= 0 && welcomeItem > screenshotItem,
      "Project must list the welcome screen after Workspace screenshot");
  assert.match(menu, /makeItem\(['"]item_welcome['"], ['"]newMenu\.welcome['"]/);

  const welcomeIcon = fs.readFileSync(
      path.join(appRoot, "media/new_menu/item_welcome.png"));
  assert.equal(welcomeIcon.toString("ascii", 1, 4), "PNG");
  assert.equal(welcomeIcon.readUInt32BE(16), 84);
  assert.equal(welcomeIcon.readUInt32BE(20), 84);

  const expectedKeys = [
    "title", "intro", "simulatorNote", "close",
    "basic.title", "basic.description",
    "advanced.title", "advanced.description",
    "empty.title", "empty.description"
  ];
  for (const language of ["cs", "en", "de", "es"]) {
    const locale = JSON.parse(fs.readFileSync(
        path.join(appRoot, `i18n/${language}.json`), "utf8"));
    assert.equal(typeof locale.newMenu.welcome, "string",
        `${language}.json is missing newMenu.welcome`);
    assert.ok(locale.newMenu.welcome.trim(),
        `${language}.json has an empty newMenu.welcome`);
    for (const key of expectedKeys) {
      const value = key.split(".").reduce((current, part) => current && current[part], locale.welcome);
      assert.equal(typeof value, "string", `${language}.json is missing welcome.${key}`);
      assert.ok(value.trim(), `${language}.json has an empty welcome.${key}`);
    }
  }
});

function loadFileDropRouting() {
  const html = fs.readFileSync(path.join(appRoot, "index.html"), "utf8");
  const startMarker = "// FILE_DROP_ROUTING_HELPERS_BEGIN";
  const endMarker = "// FILE_DROP_ROUTING_HELPERS_END";
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker);
  assert.ok(start >= 0 && end > start, "file drop routing helpers must stay testable");

  const calls = [];
  const context = vm.createContext({
    calls,
    window: {
      __espideFM_openBlocksFromString: async (...args) => calls.push(["blocks", ...args]),
      __espideFM_openTextTab: (...args) => calls.push(["text", ...args])
    },
    handleExtensionFiles: async (...args) => calls.push(["addon", ...args]),
    showImportDiagnostic: (...args) => calls.push(["error", ...args]),
    tagImportError: (error, code) => Object.assign(error, {espideImportCode: code}),
    t: (key, values) => values && values.error ? `${key}:${values.error}` : key
  });
  vm.runInContext(html.slice(start + startMarker.length, end), context);
  return {context, calls, html};
}

test("drop routing classifies project, add-on and text extensions case-insensitively", () => {
  const {context} = loadFileDropRouting();
  const classify = (name, type = "") => vm.runInContext(
      `classifyDroppedFile(${JSON.stringify({name, type})})`, context);

  assert.equal(classify("project.BLK"), "blocks");
  assert.equal(classify("project.Xml"), "blocks");
  assert.equal(classify("sensor.NEWBLK"), "addon");
  assert.equal(classify("main.PY"), "text");
  assert.equal(classify("notes.Txt"), "text");
  assert.equal(classify("config.toml"), "text");
  assert.equal(classify("README", "text/plain"), "text");
  assert.equal(classify("module.mpy", "application/octet-stream"), "unsupported");
});

test("drop routing uses existing mode loaders and installs add-ons immediately", async () => {
  const {context, calls, html} = loadFileDropRouting();
  const route = async files => {
    context.filesUnderTest = files;
    await vm.runInContext("routeDroppedFiles(filesUnderTest)", context);
  };
  const file = (name, content, type = "") => ({
    name, type, text: async () => content
  });

  await route([file("lesson.bLk", "<xml></xml>")]);
  assert.deepEqual(calls.shift().slice(0, 3), ["blocks", "<xml></xml>", "lesson.bLk"]);

  await route([file("sensor.NeWbLk", "addon")]);
  const addonCall = calls.shift();
  assert.equal(addonCall[0], "addon");
  assert.equal(addonCall[1][0].name, "sensor.NeWbLk");
  assert.equal(addonCall[2].applyImmediately, true);

  await route([file("main.py", "print(1)"), file("notes.TXT", "hello")]);
  assert.deepEqual(calls.splice(0), [
    ["text", "main.py", "print(1)"],
    ["text", "notes.TXT", "hello"]
  ]);

  await route([file("firmware.mpy", "binary", "application/octet-stream")]);
  assert.equal(calls.shift()[0], "error");
  assert.equal((html.match(/extensionsDialog\.contains\(e\.target\)/g) || []).length, 2,
      "text-mode capture handlers must leave the add-on dialog drop zone alone");
  assert.match(html, /if \(options\.applyImmediately && imported\) applyExtensionSelection\(\);/);
});

test("document drop routing remains active in text mode without duplicate imports", () => {
  const {html} = loadFileDropRouting();
  const handlerStart = html.indexOf("// Route local files from either editor mode through one shared path.");
  const handlerEnd = html.indexOf("document.addEventListener('dragover'", handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart, "shared document drop handler must exist");

  const handler = html.slice(handlerStart, handlerEnd);
  assert.doesNotMatch(handler, /projectMode\s*!==\s*['\"]blocks['\"]/,
      "the shared handler must not reject drops from text mode");
  assert.match(handler, /routeDroppedFiles\(e\.dataTransfer && e\.dataTransfer\.files\)/);
  assert.equal(
      (html.match(/routeDroppedFiles\(e\.dataTransfer && e\.dataTransfer\.files\)/g) || []).length,
      1,
      "all editor drop paths must converge on one import"
  );
});

function loadImportDiagnostics() {
  const html = fs.readFileSync(path.join(appRoot, "index.html"), "utf8");
  const startMarker = "// IMPORT_DIAGNOSTICS_HELPERS_BEGIN";
  const endMarker = "// IMPORT_DIAGNOSTICS_HELPERS_END";
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker);
  assert.ok(start >= 0 && end > start, "import diagnostics helpers must stay testable");

  const shown = [];
  class FakeDOMParser {
    parseFromString(source) {
      const invalid = source.includes("<broken>");
      return {
        documentElement: {},
        getElementsByTagName: name => name === "parsererror" && invalid ? [{}] : []
      };
    }
  }
  const context = vm.createContext({
    DOMParser: FakeDOMParser,
    console: {error() {}},
    extJsoncToJson: value => value,
    stripToolboxWrapper: value => String(value || "")
      .replace(/^<xml[^>]*>/i, "").replace(/<\/xml>\s*$/i, ""),
    show_modal_message: (...args) => shown.push(args),
    t: (key, values = {}) => key.replace(/^importDiagnostics\./, "") +
      Object.entries(values).map(([name, value]) => ` ${name}=${value}`).join("")
  });
  vm.runInContext(html.slice(start + startMarker.length, end), context);
  return {context, shown};
}

test("project diagnostics classify useful causes without echoing XML source", () => {
  const {context} = loadImportDiagnostics();
  const result = vm.runInContext(`buildImportDiagnostic(
    "project",
    new Error("DOMParser was unable to parse: <xml><block type='secret'>${"x".repeat(800)}</block>"),
    "<xml><block type='secret'></xml>",
    "broken.BLK"
  )`, context);
  assert.equal(result.problem, "projectXml");
  assert.match(result.text, /projectXmlProblem/);
  assert.match(result.text, /fileLabel name=broken\.BLK/);
  assert.doesNotMatch(result.text, /<block|secret|x{20}/);

  const unknown = vm.runInContext(`buildImportDiagnostic(
    "project", new Error("Invalid block definition for type: ds18b20_read"),
    "<xml></xml>", "sensor.xml")`, context);
  assert.equal(unknown.problem, "projectUnknownBlock");
  assert.match(unknown.text, /type=ds18b20_read/);

  const wrongRoot = vm.runInContext(`buildImportDiagnostic(
    "project", new Error("bad input"), "print('hello')", "fake.xml")`, context);
  assert.equal(wrongRoot.problem, "projectRoot");
});

test("NEWBLK validation identifies the section that needs repair", () => {
  const {context} = loadImportDiagnostics();
  const validate = source => {
    context.addonSource = source;
    return vm.runInContext(`(() => {
      try { validateAddonFileText(addonSource, "sensor.newblk"); return "ok"; }
      catch (error) { return error.espideImportCode; }
    })()`, context);
  };

  assert.equal(validate(""), "addon-empty");
  assert.equal(validate("Blockly.Blocks.test = {};"), "addon-delimiter-missing");
  assert.equal(validate("let x = 1;<!toolbox!><category></category><!toolbox!>"), "addon-delimiter-multiple");
  assert.equal(validate("let x = ;<!toolbox!><category></category>"), "addon-script");
  assert.equal(validate("let x = 1;<!toolbox!><broken>"), "addon-toolbox");
  assert.equal(validate('/* {"name": } */\nlet x = 1;<!toolbox!><category></category>'), "addon-metadata");
  assert.equal(validate("let x = 1;<!toolbox!><category></category>"), "ok");
});
