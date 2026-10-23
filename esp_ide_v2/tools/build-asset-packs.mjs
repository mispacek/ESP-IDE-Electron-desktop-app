#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FORMAT_VERSION = 'v1';
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.slice(2).includes('--check');

const packDefinitions = [
  {
    path: 'media.pak',
    source: 'media',
    extensions: new Set(['.gif', '.png', '.svg']),
  },
  {
    path: 'display_designer.pak',
    source: 'js/display_designer',
    extensions: new Set(['.mfnt', '.png']),
  },
];

const mimeTypes = new Map([
  ['.gif', 'image/gif'],
  ['.mfnt', 'application/octet-stream'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
]);

function comparePaths(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function toPosixPath(value) {
  return value.split(path.sep).join('/');
}

async function collectFiles(relativeDirectory, extensions) {
  const absoluteDirectory = path.join(appRoot, relativeDirectory);
  const files = [];

  async function visit(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => comparePaths(left.name, right.name));

    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolutePath);
      } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
        files.push({
          absolutePath,
          path: toPosixPath(path.relative(appRoot, absolutePath)),
        });
      } else if (!entry.isFile()) {
        throw new Error(`Unsupported filesystem entry in asset pack source: ${absolutePath}`);
      }
    }
  }

  await visit(absoluteDirectory);
  files.sort((left, right) => comparePaths(left.path, right.path));
  return files;
}

async function createPack(definition) {
  const sourceFiles = await collectFiles(definition.source, definition.extensions);
  if (!sourceFiles.length) {
    throw new Error(`No files found for ${definition.path}`);
  }

  const dataParts = [];
  const files = [];
  let offset = 0;

  for (const sourceFile of sourceFiles) {
    const data = await readFile(sourceFile.absolutePath);
    const extension = path.extname(sourceFile.path).toLowerCase();
    const type = mimeTypes.get(extension);
    if (!type) throw new Error(`Missing MIME type for ${sourceFile.path}`);

    files.push({ path: sourceFile.path, offset, length: data.length, type });
    dataParts.push(data);
    offset += data.length;
  }

  const manifest = { version: FORMAT_VERSION, files };
  const manifestBytes = Buffer.from(JSON.stringify(manifest), 'utf8');
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(manifestBytes.length, 0);
  const contents = Buffer.concat([header, manifestBytes, ...dataParts]);

  return {
    contents,
    descriptor: {
      path: definition.path,
      sha256: createHash('sha256').update(contents).digest('hex'),
      files,
    },
  };
}

async function writeAtomically(targetPath, contents) {
  const temporaryPath = `${targetPath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, contents);
  await rename(temporaryPath, targetPath);
}

async function assertCurrent(targetPath, expected) {
  let current;
  try {
    current = await readFile(targetPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error(`Missing generated file: ${path.relative(appRoot, targetPath)}`);
    }
    throw error;
  }
  if (!current.equals(expected)) {
    throw new Error(`Generated file is out of date: ${path.relative(appRoot, targetPath)}`);
  }
}

const builtPacks = [];
for (const definition of packDefinitions) {
  builtPacks.push(await createPack(definition));
}

const descriptor = Buffer.from(`${JSON.stringify({
  version: FORMAT_VERSION,
  packs: builtPacks.map(pack => pack.descriptor),
}, null, 2)}\n`, 'utf8');

const workerPath = path.join(appRoot, 'sw.js');
const workerSource = await readFile(workerPath, 'utf8');
const newline = workerSource.includes('\r\n') ? '\r\n' : '\n';
const fallbackPaths = Object.fromEntries(builtPacks.map(pack => [
  pack.descriptor.path,
  pack.descriptor.files.map(file => file.path),
]));
const fallbackBlock = [
  '// BEGIN GENERATED ASSET PACK FALLBACKS',
  `const ASSET_PACK_FALLBACK_PATHS = ${JSON.stringify(fallbackPaths, null, 2)};`,
  '// END GENERATED ASSET PACK FALLBACKS',
].join(newline);
const fallbackPattern = /\/\/ BEGIN GENERATED ASSET PACK FALLBACKS[\s\S]*?\/\/ END GENERATED ASSET PACK FALLBACKS/;
if (!fallbackPattern.test(workerSource)) {
  throw new Error('Missing generated asset-pack fallback markers in sw.js');
}
const updatedWorker = Buffer.from(workerSource.replace(fallbackPattern, fallbackBlock), 'utf8');

const outputs = [
  ...builtPacks.map((pack, index) => ({
    path: path.join(appRoot, packDefinitions[index].path),
    contents: pack.contents,
  })),
  { path: path.join(appRoot, 'asset-packs.json'), contents: descriptor },
  { path: workerPath, contents: updatedWorker },
];

for (const output of outputs) {
  if (checkOnly) await assertCurrent(output.path, output.contents);
  else await writeAtomically(output.path, output.contents);
}

for (const pack of builtPacks) {
  const verb = checkOnly ? 'verified' : 'built';
  console.log(`${verb} ${pack.descriptor.path}: ${pack.descriptor.files.length} files, ${pack.contents.length} bytes`);
}
