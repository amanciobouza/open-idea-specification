import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBundle, createBundleFromRelease, readArchive, verifyBundle } from '../dist/index.js';
import { code, id, makeGraph, repo } from './helpers.mjs';

function python(mode, path) {
  return JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-m', 'tests.interop_bridge', mode, path], {
    cwd: fileURLToPath(repo), encoding: 'utf8',
  }));
}

async function roundTrip(t, rootFormat) {
  const folder = await mkdtemp(join(tmpdir(), 'ois-interop-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const graph = await makeGraph(rootFormat);
  for (const [name, files] of [['root', graph.rootFiles], ['branch', graph.branchFiles], ['leaf', graph.leafFiles]]) {
    for (const [path, bytes] of files) {
      const output = join(folder, name, path);
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, bytes);
    }
  }
  const index = python('build', folder);
  const pyBundle = await readFile(join(folder, 'python-bundle.zip'));
  const verified = await verifyBundle(pyBundle);
  assert.equal(verified.manifest.ois_version, rootFormat);
  assert.equal(verified.lock.ois_version, rootFormat);
  assert.deepEqual(verified.lock.packages.map(x => x.id), [id('branch'), id('leaf')]);
  assert.deepEqual([...verified.packages.values()].map(x => x.metadata.ois_version), ['0.1.0', '0.1.0']);
  const cache = new Map();
  for (const entry of index) {
    const path = `packages/${entry.sha256}.zip`;
    const original = await readFile(join(folder, 'cache', `${entry.sha256}.zip`));
    cache.set(entry.id, { bytes: original, sha256: entry.sha256 });
    assert.deepEqual(readArchive(pyBundle).get(path), Uint8Array.from(original));
    assert.deepEqual(verified.packages.get(JSON.stringify([entry.id, entry.version])).bytes, Uint8Array.from(original));
  }
  const built = await createBundle(graph.rootFiles, ({ id }) => cache.get(id));
  const tsPath = join(folder, 'typescript-bundle.zip');
  await writeFile(tsPath, built.bytes);
  const fromPython = python('verify', tsPath);
  assert.deepEqual(fromPython.root, { id: id('root'), version: '1.0.0' });
  assert.equal(fromPython.dependencies, 2);
  assert.equal(fromPython.manifest.ois_version, rootFormat);
  assert.deepEqual((await verifyBundle(built.bytes)).lock, verified.lock);
  const leaf = cache.get(id('leaf'));
  const enclosed = readArchive(built.bytes).get(`packages/${leaf.sha256}.zip`);
  assert.deepEqual(enclosed, Uint8Array.from(leaf.bytes));
  assert.deepEqual(readArchive(enclosed).get('ATTRIBUTION.md'), graph.notice);
  const pythonRoot = readArchive(pyBundle).get('packages/root.zip');
  const repacked = await createBundleFromRelease(pythonRoot, verified.manifest.root.sha256, ({ id }) => cache.get(id));
  assert.deepEqual(readArchive(repacked.bytes).get('packages/root.zip'), pythonRoot);
  await writeFile(tsPath, repacked.bytes);
  assert.equal(python('verify', tsPath).dependencies, 2);

  // Actual deflated data must fit the declared output capacity, not just the ZIP header limit.
  if (rootFormat === '0.1.0') {
    const truncatedSize = Uint8Array.from(leaf.bytes);
    const view = new DataView(truncatedSize.buffer);
    const firstCentral = view.getUint32(truncatedSize.length - 22 + 16, true);
    view.setUint32(firstCentral + 24, 1, true);
    view.setUint32(22, 1, true);
    assert.throws(() => readArchive(truncatedSize), code('INVALID_ARCHIVE'));
  }
}

test('both SDKs verify the other SDK’s 0.1 bundle and preserve original Python archives',
  t => roundTrip(t, '0.1.0'));
test('both SDKs verify a 1.0 bundle enclosing unmodified transitive 0.1 releases',
  t => roundTrip(t, '1.0.0'));
