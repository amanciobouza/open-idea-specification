import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Miniflare } from 'miniflare';
import { makeGraph } from './helpers.mjs';

test('built SDK performs resolution, Web Crypto hashing and offline verification inside workerd', async t => {
  const graph = await makeGraph('1.0.0');
  const sdk = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8');
  const worker = `
        import { createBundle, parseIdea, verifyBundle } from './sdk.js';
        export default {
          async fetch(request) {
            const { root, releases } = await request.json();
            const source = new Map(root.map(([name, data]) => [name, new Uint8Array(data)]));
            const cache = new Map(releases);
            const made = await createBundle(source, ({ id, version }) => {
              const release = cache.get(id);
              return release?.version === version ?
                { bytes: new Uint8Array(release.bytes), sha256: release.sha256 } : undefined;
            });
            const verified = await verifyBundle(made.bytes, made.sha256);
            return Response.json({
              id: parseIdea(source.get('IDEA.md')).metadata.id,
              dependencies: verified.lock.packages.length,
              format: verified.manifest.ois_version,
              nodeProcess: typeof globalThis.process,
              digest: made.sha256,
            });
          },
        };
  `;
  const mf = new Miniflare({
    workers: [{
      config: {
        name: 'ois-smoke',
        compatibilityDate: '2025-11-25',
        compatibilityFlags: [],
        manifest: {
          mainModule: 'worker.js',
          modules: {
            'worker.js': { type: 'esm', contents: worker },
            'sdk.js': { type: 'esm', contents: sdk },
          },
        },
      },
    }],
  });
  t.after(() => mf.dispose());
  const response = await mf.dispatchFetch('https://worker.example.test/', {
    method: 'POST',
    body: JSON.stringify({
      root: [...graph.rootFiles].map(([path, bytes]) => [path, [...bytes]]),
      releases: [...graph.cache].map(([id, release]) =>
        [id, { version: release.root.version, bytes: [...release.bytes], sha256: release.sha256 }]),
    }),
  });
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const result = JSON.parse(text);
  assert.equal(result.id, 'https://example.org/ideas/root');
  assert.equal(result.dependencies, 2);
  assert.equal(result.format, '1.0.0');
  assert.match(result.digest, /^[0-9a-f]{64}$/);
  assert.equal(result.nodeProcess, 'undefined');
});
