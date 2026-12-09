import { ZStream, Z_FINISH, Z_OK, Z_STREAM_END, zlibInflate, zlibInflateEnd, zlibInflateInit2 } from 'pako';
import { check } from './errors.js';
import { foldPathSegment } from './text-profile.js';
import { decode, encode } from './text.js';

export type Files = ReadonlyMap<string, Uint8Array>;
export const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
export const MAX_ENTRIES = 1000;
const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, DESCRIPTOR = 0x08074b50;
const UTF8 = 0x800, DESCRIPTOR_FLAG = 8;
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function safePath(path: string): void {
  check(path.length > 0 && !/[\\:\u0000-\u001f\u007f]/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..') &&
    decode(encode(path), path, 'UNSAFE_PATH') === path,
  'UNSAFE_PATH', path, 'Expected a safe relative POSIX path');
}

class Paths {
  private readonly seen = new Map<string, { path: string; dir: boolean; explicit: boolean }>();
  private pathBytes = 0;

  add(path: string, dir: boolean) {
    safePath(path);
    const parts = path.split('/');
    const length = encode(path).length;
    this.pathBytes += length;
    check(length <= 4096 && parts.length <= 64 && this.pathBytes <= 256 * 1024,
      'SIZE_LIMIT', path, 'Archive paths exceed limits');
    for (let i = 0, prefix = '', key = ''; i < parts.length; i++) {
      prefix += (i ? '/' : '') + parts[i];
      key += (i ? '/' : '') + foldPathSegment(parts[i]);
      const explicit = i + 1 === parts.length;
      const directory = !explicit || dir;
      const previous = this.seen.get(key);
      check(!previous || (previous.path === prefix && previous.dir && directory && !(explicit && previous.explicit)),
        'UNSAFE_PATH', path, 'Duplicate, case-colliding or conflicting archive path');
      if (!previous || explicit) this.seen.set(key, { path: prefix, dir: directory, explicit });
    }
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

interface Entry {
  path: string;
  dir: boolean;
  method: number;
  crc: number;
  size: number;
  compressed: number;
  offset: number;
  start: number;
  end: number;
}

type Charge = (expandedBytes: number, entries: number) => void;

/** Inspect central AND local headers before allocating output or decompressing anything. */
function inspect(bytes: Uint8Array, charge?: Charge): Entry[] {
  check(bytes.length <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', '', 'ZIP exceeds the byte limit');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ok = (condition: unknown, message: string, path = '') => check(condition, 'INVALID_ARCHIVE', path, message);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = bytes.length - 22;
  const lower = Math.max(0, end - 65535);
  for (; end >= lower; end--) {
    if (u32(end) === END && end + 22 + u16(end + 20) === bytes.length) break;
  }
  ok(end >= lower, 'Missing ZIP end record');
  const count = u16(end + 10), cd = u32(end + 16);
  ok(u16(end + 4) === 0 && u16(end + 6) === 0 && count === u16(end + 8) &&
     cd + u32(end + 12) === end, 'Invalid central directory or unsupported multi-disk ZIP');
  check(count <= MAX_ENTRIES, 'SIZE_LIMIT', '', 'Too many ZIP entries');
  const paths = new Paths(), entries: Entry[] = [];
  let expanded = 0, cursor = cd;
  function extras(at: number, limit: number, path: string) {
    while (at < limit) {
      ok(at + 4 <= limit, 'Truncated ZIP extra field', path);
      const type = u16(at), length = u16(at + 2);
      ok(![0x0001, 0x000d, 0x7075, 0x756e].includes(type), 'Unsupported ZIP64, path or link extra field', path);
      at += 4 + length;
      ok(at <= limit, 'Truncated ZIP extra field', path);
    }
  }
  for (let i = 0; i < count; i++) {
    ok(cursor + 46 <= end && u32(cursor) === CENTRAL, 'Invalid central header');
    const flags = u16(cursor + 8), method = u16(cursor + 10);
    const crc = u32(cursor + 16), compressed = u32(cursor + 20), size = u32(cursor + 24);
    const nameLength = u16(cursor + 28), nameStart = cursor + 46, nameEnd = nameStart + nameLength;
    const extraEnd = nameEnd + u16(cursor + 30), next = extraEnd + u16(cursor + 32);
    const attrs = u32(cursor + 38), offset = u32(cursor + 42);
    ok(next <= end && u16(cursor + 34) === 0 && u16(cursor + 6) <= 20, 'Unsupported or truncated ZIP entry');
    ok((method === 0 || method === 8) && !(flags & ~(UTF8 | DESCRIPTOR_FLAG | (method === 8 ? 6 : 0))),
      'Unsupported ZIP compression or flags');
    const nameBytes = bytes.subarray(nameStart, nameEnd);
    ok(Boolean(flags & UTF8) || nameBytes.every(b => b < 128), 'Non-ASCII ZIP names must be marked UTF-8');
    const name = decode(nameBytes, '', 'INVALID_ARCHIVE');
    const dir = name.endsWith('/'), path = dir ? name.slice(0, -1) : name;
    const mode = (attrs >>> 16) & 0xf000;
    check((mode === 0 || mode === (dir ? 0x4000 : 0x8000)) && (!(attrs & 0x10) || dir),
      'UNSAFE_PATH', path, 'ZIP entry is not a regular file or directory');
    paths.add(path, dir);
    extras(nameEnd, extraEnd, path);
    ok((!dir || size === 0) && (method !== 0 || size === compressed), 'Inconsistent ZIP size', path);
    expanded += size;
    check(expanded <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', path, 'ZIP expansion exceeds the byte limit');

    ok(offset + 30 <= cd && u32(offset) === LOCAL, 'Invalid local header', path);
    const localName = offset + 30, localNameEnd = localName + u16(offset + 26);
    const start = localNameEnd + u16(offset + 28);
    ok(start + compressed <= cd && u16(offset + 4) === u16(cursor + 6) &&
      u16(offset + 6) === flags && u16(offset + 8) === method &&
      localNameEnd - localName === nameLength && nameBytes.every((b, j) => bytes[localName + j] === b),
      'Central and local headers disagree', path);
    extras(localNameEnd, start, path);
    let entryEnd = start + compressed;
    const descriptor = Boolean(flags & DESCRIPTOR_FLAG);
    ok([crc, compressed, size].every((value, j) => {
      const local = u32(offset + 14 + j * 4);
      return local === value || (descriptor && local === 0);
    }), 'Central and local sizes or CRC disagree', path);
    if (descriptor) {
      const matches = (at: number) => at + 12 <= cd &&
        u32(at) === crc && u32(at + 4) === compressed && u32(at + 8) === size;
      if (entryEnd + 4 <= cd && u32(entryEnd) === DESCRIPTOR && matches(entryEnd + 4)) entryEnd += 4;
      else ok(matches(entryEnd), 'Invalid ZIP data descriptor', path);
      entryEnd += 12;
    }
    entries.push({ path, dir, method, crc, size, compressed, offset, start, end: entryEnd });
    cursor = next;
  }
  ok(cursor === end, 'Unexpected central directory data');
  let offset = 0;
  for (const entry of entries.sort((a, b) => a.offset - b.offset)) {
    ok(offset === entry.offset, 'Overlapping, missing or undeclared local records', entry.path);
    offset = entry.end;
  }
  ok(offset === cd, 'Unexpected bytes before the central directory');
  charge?.(expanded, count);
  return entries;
}

function inflate(input: Uint8Array, size: number, path: string): Uint8Array {
  // One spare byte lets the decoder finish at the declared size, without ever growing the output.
  const output = new Uint8Array(size + 1);
  const stream = new ZStream();
  check(zlibInflateInit2(stream, -15) === Z_OK, 'INVALID_ARCHIVE', path, 'Could not initialize DEFLATE');
  try {
    stream.input = input;
    stream.avail_in = input.length;
    stream.output = output;
    stream.avail_out = output.length;
    const result = zlibInflate(stream, Z_FINISH);
    check(result === Z_STREAM_END && stream.avail_in === 0 && stream.total_out === size,
      'INVALID_ARCHIVE', path, 'Invalid DEFLATE stream or incorrect declared size');
    return output.subarray(0, size);
  } finally {
    zlibInflateEnd(stream);
  }
}

export function readArchive(bytes: Uint8Array, charge?: Charge): Map<string, Uint8Array> {
  check(bytes.length <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', '', 'ZIP exceeds the byte limit');
  if (!(bytes.buffer instanceof ArrayBuffer)) bytes = Uint8Array.from(bytes);
  const files = new Map<string, Uint8Array>();
  for (const entry of inspect(bytes, charge)) {
    const input = bytes.subarray(entry.start, entry.start + entry.compressed);
    const data = entry.method === 0 ? Uint8Array.from(input) : inflate(input, entry.size, entry.path);
    check(crc32(data) === entry.crc, 'INVALID_ARCHIVE', entry.path, 'ZIP CRC mismatch');
    if (!entry.dir) files.set(entry.path, data);
  }
  return files;
}

export function checkFiles(files: Files): void {
  check(files.size <= MAX_ENTRIES, 'SIZE_LIMIT', '', 'Too many files');
  const paths = new Paths();
  let size = 0;
  for (const [path, bytes] of files) {
    paths.add(path, false);
    size += bytes.length;
    check(size <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', path, 'Files exceed the byte limit');
  }
}

/** Deterministic, stored ZIP with UTF-8 names and stable timestamps. */
export function writeArchive(files: Files): Uint8Array<ArrayBuffer> {
  checkFiles(files);
  const entries = [...files].sort(([a], [b]) => order(a, b))
    .map(([path, bytes]) => ({ name: encode(path), bytes, crc: crc32(bytes), offset: 0 }));
  const localSize = entries.reduce((sum, { name, bytes }) => sum + 30 + name.length + bytes.length, 0);
  const centralSize = entries.reduce((sum, { name }) => sum + 46 + name.length, 0);
  const size = localSize + centralSize + 22;
  check(size <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', '', 'Generated ZIP exceeds the byte limit');
  const out = new Uint8Array(size), view = new DataView(out.buffer);
  const u16 = (at: number, n: number) => view.setUint16(at, n, true);
  const u32 = (at: number, n: number) => view.setUint32(at, n, true);
  let p = 0;
  function info(at: number, { name, bytes, crc }: typeof entries[number]) {
    u16(at, 20); u16(at + 2, UTF8); u16(at + 8, 33); // DOS 1980-01-01
    u32(at + 10, crc); u32(at + 14, bytes.length); u32(at + 18, bytes.length); u16(at + 22, name.length);
  }
  for (const entry of entries) {
    entry.offset = p;
    u32(p, LOCAL); info(p + 4, entry);
    out.set(entry.name, p + 30); out.set(entry.bytes, p + 30 + entry.name.length);
    p += 30 + entry.name.length + entry.bytes.length;
  }
  for (const entry of entries) {
    u32(p, CENTRAL); u16(p + 4, 0x314); info(p + 6, entry);
    u32(p + 38, 0x81a40000); u32(p + 42, entry.offset);
    out.set(entry.name, p + 46);
    p += 46 + entry.name.length;
  }
  u32(p, END); u16(p + 8, entries.length); u16(p + 10, entries.length);
  u32(p + 12, centralSize); u32(p + 16, localSize);
  return out;
}
