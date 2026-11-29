"use strict";
const sourceDir = require('node:path').resolve(__dirname, '../../js');

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const appRoot = path.join(sourceDir, "..");
const buildScript = path.join(appRoot, "tools", "build-asset-packs.mjs");
const index = JSON.parse(fs.readFileSync(path.join(appRoot, "asset-packs.json"), "utf8"));

const expectedPackSources = new Map([
  ["media.pak", {root: "media", extensions: new Set([".gif", ".png", ".svg"])}],
  ["display_designer.pak", {
    root: "js/display_designer",
    extensions: new Set([".mfnt", ".png"]),
  }],
]);

function comparePaths(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function collectExpectedFiles(definition) {
  const files = [];
  function visit(relativeDirectory) {
    const absoluteDirectory = path.join(appRoot, relativeDirectory);
    for (const entry of fs.readdirSync(absoluteDirectory, {withFileTypes: true})) {
      const relativePath = path.posix.join(relativeDirectory.replaceAll("\\", "/"), entry.name);
      if (entry.isDirectory()) visit(relativePath);
      else if (entry.isFile() && definition.extensions.has(path.extname(entry.name).toLowerCase())) {
        files.push(relativePath);
      }
    }
  }
  visit(definition.root);
  return files.sort(comparePaths);
}

test("asset-pack build outputs are current", () => {
  const result = spawnSync(process.execPath, [buildScript, "--check"], {
    cwd: appRoot,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("asset packs round-trip every selected source file", () => {
  assert.equal(index.version, "v1");
  assert.deepEqual(index.packs.map(pack => pack.path), ["media.pak", "display_designer.pak"]);

  for (const descriptor of index.packs) {
    const definition = expectedPackSources.get(descriptor.path);
    assert.ok(definition, `unexpected pack ${descriptor.path}`);
    assert.deepEqual(descriptor.files.map(file => file.path), collectExpectedFiles(definition));

    const bytes = fs.readFileSync(path.join(appRoot, descriptor.path));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), descriptor.sha256);

    const manifestLength = bytes.readUInt32LE(0);
    const manifest = JSON.parse(bytes.subarray(4, 4 + manifestLength).toString("utf8"));
    assert.deepEqual(manifest, {version: "v1", files: descriptor.files});

    const dataStart = 4 + manifestLength;
    let expectedOffset = 0;
    for (const file of manifest.files) {
      assert.equal(file.offset, expectedOffset, `${descriptor.path}:${file.path}`);
      const packedBytes = bytes.subarray(dataStart + file.offset, dataStart + file.offset + file.length);
      const sourceBytes = fs.readFileSync(path.join(appRoot, ...file.path.split("/")));
      assert.ok(packedBytes.equals(sourceBytes), `${descriptor.path}:${file.path}`);
      expectedOffset += file.length;
    }
    assert.equal(dataStart + expectedOffset, bytes.length);
  }
});

test("packed files are removed from individual precache and mfnt uses cache-first", () => {
  const workerSource = fs.readFileSync(path.join(appRoot, "sw.js"), "utf8");
  for (const descriptor of index.packs) {
    for (const file of descriptor.files) {
      assert.ok(!workerSource.includes(`  '${file.path}',`), file.path);
    }
  }
  assert.match(workerSource, /wasm\|mfnt\|mp3/);
});
