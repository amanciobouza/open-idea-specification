import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createBundle, createBundleFromRelease, createRelease, readArchive, resolve, sha256, verifyBundle, verifyRelease, writeArchive,
} from '../dist/index.js';
import { code, decode, edge, encode, fixture, id, makeGraph, source, unverifiedRelease } from './helpers.mjs';

test('resolves exact versions once, sorts the lock, preserves original package and notice bytes', async () => {
  const graph = await makeGraph();
  const calls = [];
  const fetch = request => {
    assert.ok(Object.isFrozen(request));
    calls.push(request);
    return graph.fetch(request);
  };
  const bundle = await createBundle(graph.rootFiles, fetch);
  assert.deepEqual(calls, [
    { id: id('branch'), version: '1.0.0' }, { id: id('leaf'), version: '1.0.0' },
  ]);
  const offline = await verifyBundle(bundle.bytes, bundle.sha256);
  assert.equal(offline.valid, true);
  assert.deepEqual(offline.lock.packages.map(x => x.id), [id('branch'), id('leaf')]);
  assert.deepEqual(offline.lock.packages[0].dependencies, [edge('leaf')]);
  assert.equal(offline.lock.packages[1].sha256, graph.leaf.sha256);
  assert.deepEqual(offline.warnings.map(x => x.code), ['INTEGRATION_GAP', 'LICENSE_REVIEW_REQUIRED']);
  const files = readArchive(bundle.bytes);
  const preserved = files.get(`packages/${graph.leaf.sha256}.zip`);
  assert.deepEqual(preserved, graph.leaf.bytes);
  assert.deepEqual(readArchive(preserved).get('ATTRIBUTION.md'), graph.notice);
  assert.deepEqual(files.get(`packages/${graph.branch.sha256}.zip`), graph.branch.bytes);
  assert.equal(await sha256(bundle.bytes), bundle.sha256);
  assert.deepEqual((await createBundle(graph.rootFiles, graph.fetch)).bytes, bundle.bytes);
  assert.equal((await verifyBundle(bundle.bytes)).warnings.at(-1).code, 'INTERNAL_INTEGRITY_ONLY');
  assert.deepEqual((await verifyRelease(files.get('packages/root.zip'), bundle.manifest.root.sha256, graph.fetch)).lock, offline.lock);
  const repacked = await createBundleFromRelease(files.get('packages/root.zip'), bundle.manifest.root.sha256, graph.fetch);
  assert.deepEqual(repacked.bytes, bundle.bytes);
});

for (const spec of fixture('bundle-cases.json')) {
  test(`shared bundle: ${spec.name}`, async () => {
    const graph = await makeGraph();
    const bundle = await createBundle(graph.rootFiles, graph.fetch);
    const files = readArchive(bundle.bytes);
    const manifest = structuredClone(bundle.manifest);
    const first = manifest.packages[0];
    switch (spec.operation) {
      case 'missing': files.delete(first.path); break;
      case 'undeclared': files.set('unexpected.txt', encode('Unlisted')); break;
      case 'duplicate': manifest.packages.push(first); break;
      case 'root-path': manifest.root.path = 'packages/other.zip'; break;
      case 'mismatch': files.set(first.path, encode('Not the expected bytes')); break;
    }
    files.set('bundle.yaml', encode(JSON.stringify(manifest)));
    const bytes = writeArchive(files);
    const expected = spec.operation === 'outer-digest' ? '0'.repeat(64) : await sha256(bytes);
    if (spec.error) await assert.rejects(verifyBundle(bytes, expected), code(spec.error));
    else assert.equal((await verifyBundle(bytes, expected)).valid, true);
  });
}

test('rejects missing, inaccessible, substituted, and corrupt releases before parsing', async () => {
  const root = source('root', { dependencies: [edge('leaf')] });
  await assert.rejects(resolve(root), code('DEPENDENCY_NOT_FOUND'));
  await assert.rejects(resolve(root, () => { throw new Error('inaccessible'); }), code('DEPENDENCY_NOT_FOUND'));
  await assert.rejects(resolve(root, async () => createRelease(source('leaf', { version: '2.0.0' }))), code('IDENTITY_MISMATCH'));
  await assert.rejects(resolve(root, () => ({ bytes: encode('not a ZIP'), sha256: '0'.repeat(64) })), code('HASH_MISMATCH'));
  await assert.rejects(resolve(root, () => ({ bytes: encode('not a ZIP'), sha256: 'bad' })), code('INVALID_DIGEST'));
});

test('rejects cycles and conflicting versions, including a conflict with the root', async () => {
  const branch = await unverifiedRelease(source('branch', { dependencies: [edge('root')] }));
  await assert.rejects(resolve(source('root', { dependencies: [edge('branch')] }), () => branch), code('DEPENDENCY_CYCLE'));
  await assert.rejects(resolve(source('root', { dependencies: [edge('root', 'other', '2.0.0')] })), code('VERSION_CONFLICT'));
  const leaf = await createRelease(source('leaf'));
  await assert.rejects(resolve(source('root', { dependencies: [edge('leaf', 'first'), edge('leaf', 'second', '2.0.0')] }),
    () => leaf), code('VERSION_CONFLICT'));
});

test('rejects nonexistent advertised capabilities and wrong or missing published locks', async () => {
  const graph = await makeGraph();
  const bad = source('root', {
    dependencies: [edge('leaf')], requires: ['find'],
    bindings: [{ requirement: 'find', dependency: 'leaf', capability: 'not-provided' }],
  });
  await assert.rejects(resolve(bad, graph.fetch), code('CONTRACT_MISMATCH'));
  const noLock = await unverifiedRelease(graph.branchFiles);
  await assert.rejects(resolve(graph.rootFiles, ({ id: requested }) => requested === id('branch')
    ? noLock : graph.fetch({ id: requested })), code('LOCK_MISMATCH'));
  await assert.rejects(verifyRelease(noLock.bytes, noLock.sha256, graph.fetch), code('LOCK_MISMATCH'));
  const branchFiles = readArchive(graph.branch.bytes);
  const lock = JSON.parse(decode(branchFiles.get('idea.lock.yaml')));
  lock.packages[0].sha256 = '0'.repeat(64);
  branchFiles.set('idea.lock.yaml', encode(JSON.stringify(lock)));
  await assert.rejects(createRelease(branchFiles, graph.fetch), code('LOCK_MISMATCH'));
  const wrongLock = await unverifiedRelease(branchFiles);
  await assert.rejects(resolve(graph.rootFiles, ({ id: requested }) => requested === id('branch')
    ? wrongLock : graph.fetch({ id: requested })), code('LOCK_MISMATCH'));
});

test('enforces graph depth before retrieving more releases', async () => {
  let fetches = 0;
  await assert.rejects(resolve(source('0', { dependencies: [edge('1', 'next')] }), async ({ id: url }) => {
    const n = Number(url.split('/').at(-1));
    fetches++;
    return unverifiedRelease(source(String(n), { dependencies: [edge(String(n + 1), 'next')] }));
  }), code('SIZE_LIMIT'));
  assert.equal(fetches, 32);
});

test('enforces graph width and aggregate compressed size', async () => {
  const branches = Array.from({ length: 129 }, (_, n) => edge(`child-${n}`));
  let fetches = 0;
  await assert.rejects(resolve(source('root', { dependencies: branches }), async ({ id: url }) => {
    fetches++;
    return createRelease(source(url.split('/').at(-1)));
  }), code('SIZE_LIMIT'));
  assert.equal(fetches, 128);
  const size = 17 * 1024 * 1024;
  const a = await createRelease(source('first', {}, new Map([['assets/bytes', new Uint8Array(size)]])));
  await assert.rejects(resolve(source('root', { dependencies: [edge('first'), edge('second')] }),
    ({ id: url }) => url === id('first') ? a : { bytes: new Uint8Array(size), sha256: '0'.repeat(64) }),
  code('SIZE_LIMIT'));
});

test('rejects malformed manifests, missing and extra archives, and hash tampering', async () => {
  const graph = await makeGraph();
  const bundle = await createBundle(graph.rootFiles, graph.fetch);
  await assert.rejects(verifyBundle(bundle.bytes, '0'.repeat(64)), code('HASH_MISMATCH'));
  const files = readArchive(bundle.bytes);
  const repack = (edit, expected) => {
    const copy = new Map(files);
    const manifest = structuredClone(bundle.manifest);
    edit(copy, manifest);
    copy.set('bundle.yaml', encode(JSON.stringify(manifest)));
    return assert.rejects(verifyBundle(writeArchive(copy)), code(expected));
  };
  await repack((_, manifest) => { manifest.root = []; }, 'INVALID_BUNDLE');
  await repack((_, manifest) => { manifest.packages[0].path = '../escape.zip'; }, 'UNSAFE_PATH');
  await repack((_, manifest) => { manifest.packages.push(manifest.packages[0]); }, 'INVALID_BUNDLE');
  await repack((copy, manifest) => { copy.delete(manifest.packages[0].path); }, 'MISSING_FILE');
  await repack(copy => { copy.set('undeclared', encode('x')); }, 'INVALID_BUNDLE');
  await repack((copy, manifest) => { copy.set(manifest.packages[0].path, encode('mismatch')); }, 'HASH_MISMATCH');
  await repack((_, manifest) => { manifest.root.id = id('not-root'); }, 'IDENTITY_MISMATCH');
  const extra = await createRelease(source('extra'));
  await repack((copy, manifest) => {
    const path = `packages/${extra.sha256}.zip`;
    copy.set(path, extra.bytes);
    manifest.packages.push({ id: id('extra'), version: '1.0.0', sha256: extra.sha256, path });
  }, 'INVALID_BUNDLE');
});
