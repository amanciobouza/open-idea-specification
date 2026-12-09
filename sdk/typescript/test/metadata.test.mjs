import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_IDEA_BYTES, parseIdea, validate } from '../dist/index.js';
import { code, encode, fixture, repo, source } from './helpers.mjs';

const data = fixture('idea-cases.json');
for (const spec of data.cases) {
  for (const version of ['0.1.0', '1.0.0']) {
    test(`shared IDEA.md ${version}: ${spec.name}`, () => {
      const lines = data.base.replace('ois_version: 0.1.0', `ois_version: ${version}`)
        .split('\n').map(line => spec.replace?.[line.split(':')[0]] ?? line);
      if (spec.extra) {
        const extra = spec.depth ? spec.extra.replace('DEPTH', '['.repeat(spec.depth) + '0' + ']'.repeat(spec.depth)) : spec.extra;
        lines.push(extra);
      }
      let text = `---\n${lines.join('\n')}\n---\n${spec.body ?? '# Résumé\n'}`;
      if (spec.crlf) text = text.replaceAll('\n', '\r\n');
      const bytes = spec.invalid_utf8 ? Uint8Array.from([...encode(text), 0xff]) : encode(text);
      const files = new Map(Object.entries(spec.files ?? {}).map(([path, text]) => [path, encode(text)]));
      files.set('IDEA.md', bytes);
      const result = validate(files);
      if (spec.error) {
        assert.equal(result.valid, false);
        assert.equal(result.errors[0].code, spec.error);
        assert.equal(typeof result.errors[0].path, 'string');
        assert.ok(result.errors[0].message);
      } else {
        assert.equal(result.valid, true, JSON.stringify(result));
        assert.equal(result.metadata.name, 'Conformance');
        assert.equal(result.metadata.ois_version, version);
        assert.equal(parseIdea(bytes).body, spec.crlf ? '# Résumé\r\n' : '# Résumé\n');
      }
    });
  }
}

test('structured schema diagnostics and OIS version', () => {
  const unsupported = validate(source('example', { ois_version: '2.0.0' }));
  assert.deepEqual(unsupported.errors[0], {
    code: 'UNSUPPORTED_OIS_VERSION', path: '/ois_version', message: 'Unsupported OIS format version',
  });
  assert.equal(validate(source('example', { version: '1.0.0\n' })).valid, false);
  assert.equal(validate(source('example', { dependencies: [{
    id: 'https://example.org/a', version: '^1.0.0', alias: 'a',
  }] })).errors[0].path, '/dependencies/0/version');
  assert.equal(validate(source('example', { 'bad/~key': true })).errors[0].path, '/bad~1~0key');
  assert.equal(validate(source('example', { license: undefined })).errors[0].path, '/license');
});

test('checks BCP 47 syntax beyond the lexical schema and reports offline limits', () => {
  const valid = validate(source('example', { language: 'en-u-ca-gregory' }));
  assert.equal(valid.valid, true);
  assert.equal(valid.warnings.at(-1).code, 'LANGUAGE_REVIEW_REQUIRED');
  for (const language of ['en-u', 'en-u-ca-u-nu']) {
    assert.equal(validate(source('example', { language })).errors[0].path, '/language');
  }
});

test('metadata maps treat prototype-like keys as data', () => {
  const text = `---
ois_version: 0.1.0
id: https://example.org/a
name: Safe map
description: Example
version: 1.0.0
license: CC0-1.0
extensions:
  org.example: {__proto__: null, constructor: data, valueOf: data}
---
body`;
  const { metadata } = parseIdea(encode(text));
  const extension = metadata.extensions['org.example'];
  assert.equal(Object.getPrototypeOf(extension), null);
  assert.equal(extension.__proto__, null);
  assert.equal(extension.valueOf, 'data');
});

test('bounds Markdown and front matter separately', () => {
  assert.throws(() => parseIdea(new Uint8Array(MAX_IDEA_BYTES + 1)), code('SIZE_LIMIT'));
  assert.throws(() => parseIdea(encode(`---\nx: ${'a'.repeat(1_000_000)}\n---\nbody\n`)), code('SIZE_LIMIT'));
});

test('repository examples remain valid', () => {
  for (const name of ['address-book', 'simple-crm']) {
    const bytes = readFileSync(new URL(`examples/${name}/IDEA.md`, repo));
    assert.equal(validate(bytes).valid, true);
  }
});

test('the new idea template is valid 1.0 metadata', () => {
  const bytes = readFileSync(new URL('IDEA.template.md', repo));
  const result = validate(bytes);
  assert.equal(result.valid, true, JSON.stringify(result));
  assert.equal(result.metadata.ois_version, '1.0.0');
});
