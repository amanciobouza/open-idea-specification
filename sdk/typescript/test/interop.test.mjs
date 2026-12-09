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

test('both SDKs verify the other SDK’s transitive bundle and preserve original Python archives', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ois-interop-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const graph = await makeGraph();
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
  assert.deepEqual(verified.lock.packages.map(x => x.id), [id('branch'), id('leaf')]);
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
  const truncatedSize = Uint8Array.from(leaf.bytes);
  const view = new DataView(truncatedSize.buffer);
  const firstCentral = view.getUint32(truncatedSize.length - 22 + 16, true);
  view.setUint32(firstCentral + 24, 1, true);
  view.setUint32(22, 1, true);
  assert.throws(() => readArchive(truncatedSize), code('INVALID_ARCHIVE'));
});
