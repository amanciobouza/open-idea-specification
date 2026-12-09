import { check, type Diagnostic } from './errors.js';
import validateV1Bundle from '../.generated/bundle-v1.mjs';
import { checkFormat, isOisVersion, OIS_VERSION_1_0, type OisVersion } from './format.js';
import { readPackage, yamlBytes, type Identity } from './metadata.js';
import {
  Budget, checkDigest, DIGEST, identity, key, MAX_RELEASES, resolveGraph, sha256, snapshot,
  type Resolution, type TrustedFetch, type TrustedRelease,
} from './resolver.js';
import { decode, MAX_YAML_BYTES, parseYaml } from './text.js';
import { MAX_ARCHIVE_BYTES, readArchive, safePath, writeArchive, type Files } from './zip.js';

const LOCK = 'idea.lock.yaml', MANIFEST = 'bundle.yaml', ROOT = 'packages/root.zip';
const archivePath = (digest: string) => `packages/${digest}.zip`;

export interface ArchiveRecord extends Identity { sha256: string; path: string }
export interface BundleManifest {
  ois_version: OisVersion;
  root: ArchiveRecord;
  packages: ArchiveRecord[];
}
export interface BuiltRelease extends TrustedRelease, Resolution {}
export interface BuiltBundle extends TrustedRelease {
  manifest: BundleManifest;
  warnings: Diagnostic[];
}

function chargeFiles(files: Files, budget: Budget) {
  let size = 0;
  for (const bytes of files.values()) size += bytes.length;
  budget.charge(size, files.size);
}

async function buildRelease(source: Files, fetchRelease: TrustedFetch | undefined, budget: Budget): Promise<BuiltRelease> {
  const files = snapshot(source);
  const result = await resolveGraph(files, fetchRelease, budget, false);
  if (result.root.dependencies?.length) {
    // Keep an already-valid lockfile's bytes; otherwise add one to the draft.
    if (!files.has(LOCK)) {
      const lock = yamlBytes(result.lock, LOCK);
      files.set(LOCK, lock);
    }
  }
  chargeFiles(files, budget);
  const bytes = writeArchive(files);
  budget.archive(bytes.length);
  return { ...result, bytes, sha256: await sha256(bytes) };
}

export async function createRelease(source: Files, fetchRelease?: TrustedFetch): Promise<BuiltRelease> {
  return buildRelease(source, fetchRelease, new Budget());
}

export async function verifyRelease(
  bytes: Uint8Array, expectedSha256: string, fetchRelease?: TrustedFetch,
): Promise<Resolution> {
  const { bytes: _original, sha256: _digest, ...graph } =
    await verifyRoot(bytes, expectedSha256, fetchRelease, new Budget());
  return graph;
}

async function verifyRoot(
  bytes: Uint8Array, expectedSha256: string, fetchRelease: TrustedFetch | undefined, budget: Budget,
): Promise<BuiltRelease> {
  budget.archive(bytes.length);
  const original = Uint8Array.from(bytes);
  await checkDigest(original, expectedSha256, 'root');
  const graph = await resolveGraph(readArchive(original, budget.charge), fetchRelease, budget, true);
  return { ...graph, bytes: original, sha256: expectedSha256 };
}

export async function createBundle(source: Files, fetchRelease?: TrustedFetch): Promise<BuiltBundle> {
  const budget = new Budget();
  return packBundle(await buildRelease(source, fetchRelease, budget), budget);
}

/** Bundle a verified published root without regenerating any enclosed ZIP. */
export async function createBundleFromRelease(
  bytes: Uint8Array, expectedSha256: string, fetchRelease?: TrustedFetch,
): Promise<BuiltBundle> {
  const budget = new Budget();
  return packBundle(await verifyRoot(bytes, expectedSha256, fetchRelease, budget), budget);
}

async function packBundle(release: BuiltRelease, budget: Budget): Promise<BuiltBundle> {
  const files = new Map([[ROOT, release.bytes]]);
  const manifest: BundleManifest = {
    ois_version: release.root.ois_version, root: { ...identity(release.root), sha256: release.sha256, path: ROOT }, packages: [],
  };
  for (const entry of release.lock.packages) {
    const path = archivePath(entry.sha256);
    const { bytes } = release.packages.get(key(entry))!;
    files.set(path, bytes);
    manifest.packages.push({ ...identity(entry), sha256: entry.sha256, path });
  }
  const manifestBytes = yamlBytes(manifest, MANIFEST);
  files.set(MANIFEST, manifestBytes);
  chargeFiles(files, budget);
  const bytes = writeArchive(files);
  return { bytes, sha256: await sha256(bytes), manifest, warnings: release.warnings };
}

function manifestRecord(value: unknown, root: boolean): ArchiveRecord {
  check(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_BUNDLE', MANIFEST, 'Invalid archive record');
  const { id, version, sha256, path } = value as Record<string, unknown>;
  check(Object.keys(value).length === 4 && typeof id === 'string' && typeof version === 'string' &&
    typeof sha256 === 'string' && DIGEST.test(sha256) && typeof path === 'string',
  'INVALID_BUNDLE', MANIFEST, 'Invalid archive record fields');
  safePath(path);
  check(path === (root ? ROOT : archivePath(sha256)), 'INVALID_BUNDLE', path, 'Noncanonical bundle archive path');
  return { id, version, sha256, path };
}

export interface VerifiedBundle extends Resolution {
  valid: true;
  manifest: BundleManifest;
}

/** Offline verification. Without an independently trusted digest this proves internal integrity only. */
export async function verifyBundle(bytes: Uint8Array, expectedSha256?: string): Promise<VerifiedBundle> {
  check(bytes.length <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', '', 'Bundle exceeds the byte limit');
  const original = expectedSha256 !== undefined ? Uint8Array.from(bytes) : bytes;
  if (expectedSha256 !== undefined) await checkDigest(original, expectedSha256, MANIFEST);
  const budget = new Budget();
  const files = readArchive(original, budget.charge);
  const manifestBytes = files.get(MANIFEST);
  check(manifestBytes, 'MISSING_FILE', MANIFEST, 'Missing bundle manifest');
  check(manifestBytes.length <= MAX_YAML_BYTES, 'SIZE_LIMIT', MANIFEST, 'Manifest exceeds the byte limit');
  const value = parseYaml(decode(manifestBytes, MANIFEST, 'INVALID_YAML'), MANIFEST);
  checkFormat(value, MANIFEST);
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 3 && isOisVersion(value.ois_version) && Array.isArray(value.packages),
  'INVALID_BUNDLE', MANIFEST, 'Invalid bundle manifest');
  check(value.packages.length <= MAX_RELEASES, 'SIZE_LIMIT', MANIFEST, 'Too many package records');
  if (value.ois_version === OIS_VERSION_1_0) {
    check(validateV1Bundle(value), 'INVALID_BUNDLE', MANIFEST, 'Invalid 1.0 bundle manifest structure');
  }
  const rootRecord = manifestRecord(value.root, true);
  const packages = value.packages.map(record => manifestRecord(record, false));
  const declared = new Set([MANIFEST]);
  const records = new Map<string, ArchiveRecord>();
  for (const record of [rootRecord, ...packages]) {
    check(!records.has(key(record)) && !declared.has(record.path),
      'INVALID_BUNDLE', record.path, 'Duplicate identity/version or archive path');
    check(files.has(record.path), 'MISSING_FILE', record.path, 'Missing declared package archive');
    records.set(key(record), record);
    declared.add(record.path);
  }
  check(files.size === declared.size, 'INVALID_BUNDLE', MANIFEST, 'Undeclared files in bundle');

  const rootBytes = files.get(ROOT)!;
  budget.archive(rootBytes.length);
  await checkDigest(rootBytes, rootRecord.sha256, ROOT);
  const rootFiles = readArchive(rootBytes, budget.charge);
  const { metadata: rootMetadata } = readPackage(rootFiles);
  check(key(rootMetadata) === key(rootRecord), 'IDENTITY_MISMATCH', ROOT,
    'Bundle manifest disagrees with root package identity');
  check(rootMetadata.ois_version === value.ois_version, 'FORMAT_VERSION_CONFLICT', MANIFEST,
    'Bundle manifest must use the format of its root release');
  const graph = await resolveGraph(rootFiles, requested => {
    const record = records.get(key(requested));
    return record && { bytes: files.get(record.path)!, sha256: record.sha256 };
  }, budget, true);
  check(graph.packages.size === packages.length, 'INVALID_BUNDLE', MANIFEST, 'Bundle has unreachable packages');
  if (expectedSha256 === undefined) graph.warnings.push({
    code: 'INTERNAL_INTEGRITY_ONLY', path: MANIFEST, message: 'No independently trusted bundle digest was checked.',
  });
  return { valid: true, ...graph, manifest: { ois_version: value.ois_version, root: rootRecord, packages } };
}
