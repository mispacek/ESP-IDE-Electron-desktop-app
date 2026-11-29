const sourceDir = require('node:path').resolve(__dirname, '../../js');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const source = readFileSync(join(sourceDir, 'filemanager.js'), 'utf8');

function setup() {
  const observed = {refreshes: 0, summary: null, sent: []};
  const page = {
    document: {readyState: 'loading', addEventListener() {}, getElementById() {return null;}},
    console, setTimeout, clearTimeout, setInterval() {return 1;}, clearInterval() {},
    closeFM() {}, getActiveLink: () => 'none', mp: () => null
  };
  page.window = page;
  vm.createContext(page);
  vm.runInContext(source, page);
  page.showUploadDialog = () => {};
  page.sendOneFile = async (file, path) => {
    observed.sent.push(path);
    if (file.name === 'bad.bin') throw new Error('BLE Error reason=file errno=20');
  };
  page.finishBatchDialog = (ok, fail) => {
    observed.summary = {ok: Array.from(ok), fail: Array.from(fail)};
  };
  // The live regression overwrote the useful upload failure with this error.
  page.loadDirectoryContents = async () => {
    observed.refreshes++;
    observed.summary = 'list error: 20';
  };
  return {page, observed};
}

for (const names of [['bad.bin'], ['good.bin', 'bad.bin']]) {
  test(`file picker preserves failed upload details: ${names.join(', ')}`, async () => {
    const {page, observed} = setup();
    page.processFilesAndDirs(names.map(name => ({name})), '/test');
    await new Promise(setImmediate);
    assert.equal(observed.refreshes, 0);
    assert.equal(observed.summary.fail[0].err, 'BLE Error reason=file errno=20');
    assert.equal(observed.summary.ok.length, names.length - 1);
    assert.deepEqual(observed.sent, names.map(name => `/test/${name}`));
    assert.equal(vm.runInContext('uploadingBatch', page), false);
  });
}

test('successful file-picker upload still refreshes the directory', async () => {
  const {page, observed} = setup();
  page.processFilesAndDirs([{name: 'good.bin'}], '/test');
  await new Promise(setImmediate);
  assert.equal(observed.refreshes, 1);
  assert.deepEqual(observed.sent, ['/test/good.bin']);
});

test('drag-and-drop preserves the error and releases locks for another upload', async () => {
  const {page, observed} = setup();
  const drop = name => ({
    preventDefault() {},
    dataTransfer: {items: [{webkitGetAsEntry: () => ({isFile: true, file: cb => cb({name})})}]}
  });
  await page.handleDrop(drop('bad.bin'));
  assert.equal(observed.refreshes, 0);
  assert.equal(observed.summary.fail[0].err, 'BLE Error reason=file errno=20');
  assert.equal(vm.runInContext('uploadingBatch || statusRunning', page), false);
  await page.handleDrop(drop('good.bin'));
  assert.equal(observed.refreshes, 1);
  assert.deepEqual(observed.sent, ['/bad.bin', '/good.bin']);
});
