import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBundle, readArchive, resolve, verifyBundle, writeArchive } from '../dist/index.js';
import { code, decode, edge, encode, fixture, id, source, unverifiedRelease } from './helpers.mjs';

for (const spec of fixture('v1-version-cases.json')) {
  test(`shared format dispatch: ${spec.name}`, async () => {
    async function run() {
      const root = source('root', { ois_version: spec.root });
      switch (spec.operation) {
        case 'resolve': {
          const files = source('leaf', { ois_version: spec.child });
          if (spec.childLock) {
            const lock = { ois_version: spec.childLock, root: { id: id('leaf'), version: '1.0.0' }, packages: [] };
            files.set('idea.lock.yaml', encode(JSON.stringify(lock)));
          }
          const child = await unverifiedRelease(files);
          const parent = source('root', { ois_version: spec.root, dependencies: [edge('leaf')] });
          const result = await resolve(parent, () => child);
          const [release] = result.packages.values();
          assert.equal(release.metadata.ois_version, spec.child);
          assert.deepEqual(release.bytes, child.bytes);
          assert.equal(result.lock.ois_version, spec.root);
          break;
        }
        case 'lock': {
          const lock = { ois_version: spec.marker, root: { id: id('root'), version: '1.0.0' }, packages: [] };
          root.set('idea.lock.yaml', encode(JSON.stringify(lock)));
          assert.equal((await resolve(root)).lock.ois_version, spec.root);
          break;
        }
        case 'bundle': {
          const bundle = await createBundle(root);
          const files = readArchive(bundle.bytes);
          const manifest = JSON.parse(decode(files.get('bundle.yaml')));
          assert.equal(manifest.ois_version, spec.root);
          manifest.ois_version = spec.marker;
          files.set('bundle.yaml', encode(JSON.stringify(manifest)));
          assert.equal((await verifyBundle(writeArchive(files))).manifest.ois_version, spec.root);
          break;
        }
        default: assert.fail(`Unknown case: ${spec.operation}`);
      }
    }
    if (spec.error) await assert.rejects(run, code(spec.error));
    else await run();
  });
}

test('format checks also apply to a previously resolved dependency', async () => {
  const child = await unverifiedRelease(source('child', { ois_version: '1.0.0' }));
  const branch = await unverifiedRelease(source('branch', { dependencies: [edge('child')] }));
  const root = source('root', { ois_version: '1.0.0', dependencies: [edge('child', 'a'), edge('branch', 'z')] });
  await assert.rejects(resolve(root, ({ id: requested }) => requested === id('child') ? child : branch),
    code('FORMAT_VERSION_CONFLICT'));
});
