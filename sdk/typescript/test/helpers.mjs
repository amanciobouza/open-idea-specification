import { readFileSync } from 'node:fs';
import { createRelease, writeArchive, sha256 } from '../dist/index.js';

export const repo = new URL('../../../', import.meta.url);
export const fixture = name => JSON.parse(readFileSync(new URL(`tests/fixtures/${name}`, repo), 'utf8'));
export const encode = text => new TextEncoder().encode(text);
export const decode = bytes => new TextDecoder().decode(bytes);
export const id = name => `https://example.org/ideas/${name}`;
export const edge = (name, alias = name, version = '1.0.0') => ({ id: id(name), version, alias });
export const code = expected => error => error.errors?.[0]?.code === expected;

export function source(name, extras = {}, notices = new Map()) {
  return new Map([...notices, ['IDEA.md', encode(`---
${JSON.stringify({
  ois_version: '0.1.0', id: id(name), version: '1.0.0', name,
  description: `${name} test idea`, license: 'CC0-1.0', ...extras,
})}
---
# ${name}

License notice: https://creativecommons.org/publicdomain/zero/1.0/
`)]]);
}

export async function makeGraph(rootFormat = '0.1.0') {
  const notice = encode('Attribution notice — original bytes.\r\n');
  const leafFiles = source('leaf', { provides: ['search'], license: 'CC-BY-4.0' }, new Map([
    ['ATTRIBUTION.md', notice],
    ['LICENSE', encode('CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/\n')],
  ]));
  const cache = new Map();
  const fetch = async ({ id }) => cache.get(id);
  const leaf = await createRelease(leafFiles);
  cache.set(id('leaf'), leaf);
  const branchFiles = source('branch', { dependencies: [edge('leaf')], requires: ['find'],
    bindings: [{ requirement: 'find', dependency: 'leaf', capability: 'search' }] });
  const branch = await createRelease(branchFiles, fetch);
  cache.set(id('branch'), branch);
  const rootFiles = source('root', { ois_version: rootFormat, dependencies: [edge('leaf', 'z-direct'), edge('branch', 'a-branch')],
    requires: ['unbound'] });
  return { rootFiles, branchFiles, leafFiles, cache, fetch, leaf, branch, notice };
}

export async function unverifiedRelease(files) {
  const bytes = writeArchive(files);
  return { bytes, sha256: await sha256(bytes) };
}
