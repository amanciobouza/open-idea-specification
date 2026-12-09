import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  createBundleFromRelease, createRelease, parseIdea, readArchive, releaseKey,
  resolve, validate, verifyBundle, writeArchive,
} from '../dist/index.js';
import { code, encode, repo } from './helpers.mjs';

const cases = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-m', 'tests.compat_corpus'], {
  cwd: fileURLToPath(repo), encoding: 'utf8',
}));

for (const sample of cases) {
  test(`generated documents and ZIPs ${sample.label}`, () => {
    const bytes = encode(sample.markdown);
    const valid = validate(bytes);
    assert.equal(valid.valid, true, JSON.stringify(valid));
    assert.equal(valid.metadata.name, sample.label);
    assert.equal(parseIdea(bytes).body.trimEnd(), sample.body);
    const invalid = validate(encode(sample.invalid));
    assert.equal(invalid.valid, false);
    assert.equal(invalid.errors[0].code, sample.error);
    const mutatedText = Uint8Array.from(bytes);
    mutatedText[sample.markdown_offset] ^= sample.bit;
    const report = validate(mutatedText);
    if (report.valid) assert.deepEqual(report.metadata, parseIdea(mutatedText).metadata);
    else for (const field of ['code', 'path', 'message']) assert.equal(typeof report.errors[0][field], 'string');

    const files = new Map(Object.entries(sample.zip_files)
      .map(([name, value]) => [name, Uint8Array.from(Buffer.from(value, 'base64'))]));
    const archive = writeArchive(files);
    assert.deepEqual(readArchive(archive), files);
    assert.throws(() => readArchive(archive.subarray(0, -sample.truncate)), code('INVALID_ARCHIVE'));
    const mutatedZip = Uint8Array.from(archive);
    mutatedZip[sample.zip_offset % mutatedZip.length] ^= sample.bit;
    let unpacked;
    try {
      unpacked = readArchive(mutatedZip);
    } catch (error) {
      assert.equal(typeof error.errors?.[0]?.code, 'string');
    }
    if (unpacked) assert.deepEqual(unpacked, files);
  });

  test(`generated graphs and bundles ${sample.label}`, async () => {
    const { nodes, reachable, target } = sample.graph;
    const sources = nodes.map(node => new Map([['IDEA.md', encode(`---\n${JSON.stringify(node)}\n---\n# Example\n`)]]));
    const cache = new Map();
    const fetch = request => cache.get(releaseKey(request));
    for (let i = nodes.length - 1; i >= 0; --i) {
      cache.set(releaseKey(nodes[i]), await createRelease(sources[i], fetch));
    }
    const calls = [];
    const result = await resolve(sources[0], request => {
      calls.push(request.id);
      return fetch(request);
    });
    assert.deepEqual(calls.sort(), reachable);
    assert.deepEqual(result.lock.packages.map(record => record.id), reachable);
    assert.deepEqual((await resolve(sources[0], fetch)).lock, result.lock);

    const original = fetch(nodes[0]);
    const packed = await createBundleFromRelease(original.bytes, original.sha256, fetch);
    const verified = await verifyBundle(packed.bytes, packed.sha256);
    const enclosed = readArchive(packed.bytes);
    assert.deepEqual(enclosed.get('packages/root.zip'), original.bytes);
    assert.deepEqual(verified.manifest.packages.map(record => record.id), reachable);
    for (const record of verified.manifest.packages) {
      assert.deepEqual(enclosed.get(record.path), fetch(record).bytes);
    }

    await assert.rejects(resolve(sources[0], request => request.id === target ? undefined : fetch(request)),
      code('DEPENDENCY_NOT_FOUND'));
    await assert.rejects(resolve(sources[0], request => request.id === target
      ? { bytes: fetch(request).bytes, sha256: '0'.repeat(64) } : fetch(request)), code('HASH_MISMATCH'));
  });
}
