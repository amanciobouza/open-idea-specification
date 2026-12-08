import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ARCHIVE_BYTES, readArchive, writeArchive } from '../dist/index.js';
import { code, encode } from './helpers.mjs';

function editArchive(files, edit) {
  const data = writeArchive(new Map(Object.entries(files).map(([path, value]) => [path, encode(value)])));
  const view = new DataView(data.buffer);
  const end = data.length - 22;
  edit(data, view, view.getUint32(end + 16, true), end);
  return data;
}

test('rejects traversal, duplicate/case-colliding entries and symlinks on read, not just write', () => {
  const renamed = (from, to) => editArchive({ [from]: 'x' }, (data, _view, cd) => {
    data.set(encode(to), 30);
    data.set(encode(to), cd + 46);
  });
  for (const [from, to] of [['xx/file', '../file'], ['xxx', '/xx'], ['a-x', 'a\\x'], ['axx', 'a\0x']]) {
    assert.throws(() => readArchive(renamed(from, to)), code('UNSAFE_PATH'));
  }
  for (const rename of ['ab', 'AB']) {
    const archive = editArchive({ ab: '1', cd: '2' }, (data, _view, cd) => {
      data.set(encode(rename), 33 + 30);
      data.set(encode(rename), cd + 48 + 46);
    });
    assert.throws(() => readArchive(archive), code('UNSAFE_PATH'));
  }
  const symlink = editArchive({ link: 'relative' }, (_data, view, cd) => view.setUint32(cd + 38, 0xa1ff0000, true));
  assert.throws(() => readArchive(symlink), code('UNSAFE_PATH'));
  for (const paths of [['a', 'a/x'], ['A/x', 'a/y'], ['straße', 'STRASSE']]) {
    assert.throws(() => writeArchive(new Map(paths.map(path => [path, encode('x')]))), code('UNSAFE_PATH'));
  }
});

test('rejects corrupted ZIP structure, CRC, archive limits and inconsistent headers', () => {
  assert.throws(() => readArchive(new Uint8Array(MAX_ARCHIVE_BYTES + 1)), code('SIZE_LIMIT'));
  assert.throws(() => readArchive(encode('not a ZIP')), code('INVALID_ARCHIVE'));
  const tooMany = editArchive({ a: 'x' }, (_data, view, _cd, end) => {
    view.setUint16(end + 8, 1001, true); view.setUint16(end + 10, 1001, true);
  });
  assert.throws(() => readArchive(tooMany), code('SIZE_LIMIT'));
  const cases = [
    data => { data[31] ^= 1; }, // CRC
    data => { data[30] ^= 1; }, // local filename disagrees
    (_data, view, cd) => view.setUint32(cd + 42, cd, true), // offset into central directory
    (_data, view, cd) => view.setUint16(cd + 8, 1, true), // encrypted
    (_data, view, _cd, end) => view.setUint32(end + 16, 0xffffffff, true), // invalid central offset
  ];
  for (const edit of cases) assert.throws(() => readArchive(editArchive({ a: 'x' }, edit)), code('INVALID_ARCHIVE'));
  const declaredBomb = editArchive({ a: 'x' }, (_data, view, cd) => {
    view.setUint16(cd + 10, 8, true); view.setUint32(cd + 24, MAX_ARCHIVE_BYTES + 1, true);
  });
  assert.throws(() => readArchive(declaredBomb), code('SIZE_LIMIT'));
});

test('round trips non-ASCII POSIX paths, empty files and sliced buffers', () => {
  const files = new Map([['assets/café.txt', encode('café')], ['empty', new Uint8Array()]]);
  const raw = writeArchive(files);
  const padded = new Uint8Array(raw.length + 16);
  padded.set(raw, 8);
  assert.deepEqual(readArchive(padded.subarray(8, -8)), files);
});

test('checks streaming ZIP data descriptors against the central directory', () => {
  const files = new Map([['a', encode('streamed')]]);
  const archive = writeArchive(files);
  const original = new DataView(archive.buffer);
  const cd = original.getUint32(archive.length - 6, true);
  const streamed = new Uint8Array(archive.length + 16);
  streamed.set(archive.subarray(0, cd));
  streamed.set(archive.subarray(cd), cd + 16);
  const view = new DataView(streamed.buffer);
  view.setUint16(6, original.getUint16(6, true) | 8, true);
  view.setUint16(cd + 16 + 8, view.getUint16(6, true), true);
  view.setUint32(streamed.length - 6, cd + 16, true);
  view.setUint32(cd, 0x08074b50, true);
  for (const i of [0, 4, 8]) {
    view.setUint32(cd + 4 + i, original.getUint32(14 + i, true), true);
    view.setUint32(14 + i, 0, true);
  }
  assert.deepEqual(readArchive(streamed), files);
  streamed[cd + 4] ^= 0xff;
  assert.throws(() => readArchive(streamed), code('INVALID_ARCHIVE'));
});
