#!/usr/bin/env node
import { open } from 'node:fs/promises';
import { MAX_ARCHIVE_BYTES, MAX_IDEA_BYTES, OISError, readArchive, validate, verifyBundle } from './dist/index.js';

async function readBounded(path, limit) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Expected a regular file within the size limit');
    const bytes = new Uint8Array(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('File size changed while reading');
    return bytes.subarray(0, offset);
  } finally {
    await file.close();
  }
}

const [command, target, expectedSha256, ...additional] = process.argv.slice(2);
try {
  if (!target || additional.length || !['validate', 'verify-bundle'].includes(command) ||
      (command === 'validate' && expectedSha256 !== undefined)) {
    throw new Error('Usage: ois-ts validate <IDEA.md|package.zip> | ois-ts verify-bundle <bundle.zip> [sha256]');
  }
  const zip = command === 'verify-bundle' || /\.zip$/i.test(target);
  const bytes = await readBounded(target, zip ? MAX_ARCHIVE_BYTES : MAX_IDEA_BYTES);
  if (command === 'validate') {
    const report = validate(zip ? readArchive(bytes) : bytes);
    console.log(JSON.stringify(report, null, 2));
    if (!report.valid) process.exitCode = 1;
  } else {
    const { valid, manifest, warnings } = await verifyBundle(bytes, expectedSha256);
    console.log(JSON.stringify({ valid, manifest, warnings }, null, 2));
  }
} catch (error) {
  const errors = error instanceof OISError ? error.errors : [{ code: 'CLI_ERROR', path: target ?? '', message: error.message }];
  console.error(JSON.stringify({ valid: false, errors }, null, 2));
  process.exitCode = 1;
}
