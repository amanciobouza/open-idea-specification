import { check, licenseWarning, OISError, type Diagnostic } from './errors.js';
import validateV1Lock from '../.generated/lockfile-v1.mjs';
import { checkChildFormat, checkFormat, OIS_VERSION_1_0, type OisVersion } from './format.js';
import equal from './json-equal.js';
import { metadataWarnings, readPackage, type Dependency, type Identity, type Metadata } from './metadata.js';
import { decode, MAX_YAML_BYTES, parseYaml } from './text.js';
import { checkFiles, MAX_ARCHIVE_BYTES, readArchive, type Files } from './zip.js';

export const MAX_RELEASES = 128;
const MAX_GRAPH_DEPTH = 32, MAX_EDGES = 4096;
export const DIGEST = /^[0-9a-f]{64}$/;
const LOCK_PATH = 'idea.lock.yaml';
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const identity = ({ id, version }: Identity): Identity => ({ id, version });
export const key = ({ id, version }: Identity): string => JSON.stringify([id, version]);
const edges = (m: Metadata) => [...(m.dependencies ?? [])].sort((a, b) => order(a.alias, b.alias));

export interface TrustedRelease {
  bytes: Uint8Array;
  /** Expected digest from trusted release metadata or a previously trusted lockfile. */
  sha256: string;
}

/** The SDK never dereferences IDs. The caller owns registry/cache policy and download limits. */
export type TrustedFetch = (identity: Readonly<Identity>) =>
  TrustedRelease | undefined | Promise<TrustedRelease | undefined>;

export interface ResolvedRelease extends TrustedRelease { metadata: Metadata }
export interface LockEntry extends Identity { sha256: string; dependencies: Dependency[] }
export interface Lockfile {
  ois_version: OisVersion;
  root: Identity;
  packages: LockEntry[];
}
export interface Resolution {
  root: Metadata;
  packages: ReadonlyMap<string, ResolvedRelease>;
  lock: Lockfile;
  warnings: Diagnostic[];
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  check(bytes.length <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', '', 'Archive exceeds the byte limit');
  const input = bytes.buffer instanceof ArrayBuffer ? bytes as Uint8Array<ArrayBuffer> : Uint8Array.from(bytes);
  const hash = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function checkDigest(bytes: Uint8Array, expected: string, path: string): Promise<void> {
  check(typeof expected === 'string' && DIGEST.test(expected), 'INVALID_DIGEST', path,
    'Expected a trusted lowercase SHA-256 digest');
  check(await sha256(bytes) === expected, 'HASH_MISMATCH', path, 'Archive SHA-256 differs from expected digest');
}

export function snapshot(files: Files): Map<string, Uint8Array> {
  checkFiles(files);
  return new Map([...files].map(([path, bytes]) => [path, Uint8Array.from(bytes)]));
}

export class Budget {
  private compressed = 0;
  private expanded = 0;
  private entries = 0;

  archive(size: number) {
    this.compressed += size;
    check(this.compressed <= MAX_ARCHIVE_BYTES, 'SIZE_LIMIT', '', 'Cumulative archive bytes exceed the limit');
  }

  charge = (bytes: number, entries: number) => {
    this.expanded += bytes;
    this.entries += entries;
    check(this.expanded <= 64 * 1024 * 1024 && this.entries <= 8000,
      'SIZE_LIMIT', '', 'Cumulative ZIP expansion exceeds limits');
  };
}

function makeLock(root: Metadata, found: ReadonlyMap<string, ResolvedRelease>): Lockfile {
  const reachable = new Set<string>();
  function collect(m: Metadata) {
    for (const edge of edges(m)) {
      const k = key(edge);
      if (reachable.has(k)) continue;
      reachable.add(k);
      collect(found.get(k)!.metadata);
    }
  }
  collect(root);
  return {
    ois_version: root.ois_version, root: identity(root),
    packages: [...reachable].map(k => found.get(k)!)
      .sort((a, b) => order(a.metadata.id, b.metadata.id))
      .map(pkg => ({
        ...identity(pkg.metadata), sha256: pkg.sha256,
        dependencies: edges(pkg.metadata).map(edge => ({ ...identity(edge), alias: edge.alias })),
      })),
  };
}

function readLock(files: Files, root: Metadata) {
  const bytes = files.get(LOCK_PATH);
  if (!bytes) return;
  check(bytes.length <= MAX_YAML_BYTES, 'SIZE_LIMIT', LOCK_PATH, 'Lockfile exceeds the byte limit');
  const actual = parseYaml(decode(bytes, LOCK_PATH, 'INVALID_YAML'), LOCK_PATH);
  checkFormat(actual, LOCK_PATH);
  check(actual && typeof actual === 'object' && !Array.isArray(actual) && actual.ois_version === root.ois_version,
    'LOCK_MISMATCH', LOCK_PATH, 'Lockfile must use the format of its release');
  if (root.ois_version === OIS_VERSION_1_0) {
    check(validateV1Lock(actual), 'LOCK_MISMATCH', LOCK_PATH, 'Invalid 1.0 lockfile structure');
  }
  return actual;
}

function verifyLock(actual: unknown, lock: Lockfile): void {
  check(equal(lock, actual), 'LOCK_MISMATCH', LOCK_PATH, `Lockfile disagrees with resolved graph for ${lock.root.id}`);
}

export async function resolve(
  files: Files, fetchRelease?: TrustedFetch,
): Promise<Resolution> {
  return resolveGraph(snapshot(files), fetchRelease, new Budget(), false);
}

export async function resolveGraph(
  files: Files, fetchRelease: TrustedFetch | undefined, budget: Budget, publishedRoot: boolean,
): Promise<Resolution> {
  const { metadata: root } = readPackage(files);
  const rootLock = readLock(files, root);
  const versions = new Map<string, string>();
  const active = new Set<string>();
  const packages = new Map<string, ResolvedRelease>();
  const warnings: Diagnostic[] = [];
  let edgeCount = 0;

  async function visit(m: Metadata, depth: number): Promise<number> {
    versions.set(m.id, m.version);
    active.add(key(m));
    let height = 0;
    const children = new Map<string, Metadata>();
    const dependencies = edges(m);
    edgeCount += dependencies.length;
    check(edgeCount <= MAX_EDGES, 'SIZE_LIMIT', m.id, 'Dependency graph has too many edges');
    for (const edge of dependencies) {
      const k = key(edge);
      check(!active.has(k), 'DEPENDENCY_CYCLE', edge.id, 'Dependency cycle');
      check(!versions.has(edge.id) || versions.get(edge.id) === edge.version,
        'VERSION_CONFLICT', edge.id, 'Conflicting exact versions of the same identity');
      check(depth < MAX_GRAPH_DEPTH, 'SIZE_LIMIT', edge.id, 'Dependency graph exceeds depth limit');
      let release = packages.get(k);
      let childHeight = heights.get(k);
      if (!release) {
        check(versions.size <= MAX_RELEASES, 'SIZE_LIMIT', edge.id, 'Too many dependency releases');
        let fetched: TrustedRelease | undefined;
        try {
          fetched = await fetchRelease?.(Object.freeze(identity(edge)));
        } catch (cause) {
          if (cause instanceof OISError) throw cause;
          throw new OISError([{ code: 'DEPENDENCY_NOT_FOUND', path: edge.id,
            message: `Cannot access release ${edge.version}` }], { cause });
        }
        check(fetched, 'DEPENDENCY_NOT_FOUND', edge.id, `Missing release ${edge.version}`);
        const { bytes, sha256: expected } = fetched;
        check(bytes instanceof Uint8Array, 'INVALID_ARCHIVE', edge.id, 'Trusted fetch must return archive bytes');
        budget.archive(bytes.length);
        const original = Uint8Array.from(bytes);
        await checkDigest(original, expected, edge.id);
        const childFiles = readArchive(original, budget.charge);
        const { metadata } = readPackage(childFiles);
        check(key(metadata) === k, 'IDENTITY_MISMATCH', edge.id, `Expected exact release ${edge.version}`);
        checkChildFormat(m.ois_version, metadata.ois_version, edge.id);
        const childLock = readLock(childFiles, metadata);
        childHeight = await visit(metadata, depth + 1);
        check(childLock || !metadata.dependencies?.length, 'LOCK_MISMATCH', LOCK_PATH,
          `Missing lockfile for ${metadata.id}`);
        if (childLock) verifyLock(childLock, makeLock(metadata, packages));
        release = { metadata, bytes: original, sha256: expected };
        packages.set(k, release);
        heights.set(k, childHeight);
      } else checkChildFormat(m.ois_version, release.metadata.ois_version, edge.id);
      height = Math.max(height, 1 + childHeight!);
      check(depth + height <= MAX_GRAPH_DEPTH, 'SIZE_LIMIT', edge.id, 'Dependency graph exceeds depth limit');
      children.set(edge.alias, release.metadata);
    }

    for (const binding of m.bindings ?? []) {
      check(children.get(binding.dependency)?.provides?.includes(binding.capability), 'CONTRACT_MISMATCH', m.id,
        `Dependency ${binding.dependency} does not provide ${binding.capability}`);
    }
    const bound = new Set(m.bindings?.map(binding => binding.requirement));
    for (const requirement of m.requires ?? []) {
      if (!bound.has(requirement)) warnings.push({ code: 'INTEGRATION_GAP', path: m.id,
        message: `Unbound requirement: ${requirement}` });
    }
    warnings.push(...metadataWarnings(m, m.id));
    active.delete(key(m));
    return height;
  }

  const heights = new Map<string, number>();
  await visit(root, 0);
  check(rootLock || !publishedRoot || !root.dependencies?.length, 'LOCK_MISMATCH', LOCK_PATH,
    `Missing lockfile for ${root.id}`);
  const lock = makeLock(root, packages);
  if (rootLock) verifyLock(rootLock, lock);
  return { root, packages, lock, warnings: [...warnings, licenseWarning] };
}
