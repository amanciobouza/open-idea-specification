export { OISError, type Diagnostic } from './errors.js';
export { OIS_VERSION, OIS_VERSION_1_0, type OisVersion } from './format.js';
export {
  parseIdea, readPackage, validate,
  type Actor, type Binding, type Dependency, type IdeaDocument, type Identity, type Metadata, type ValidationResult,
} from './metadata.js';
export {
  resolve, sha256, key as releaseKey, type LockEntry, type Lockfile, type Resolution, type ResolvedRelease,
  type TrustedFetch, type TrustedRelease,
} from './resolver.js';
export {
  createRelease, verifyRelease, createBundle, createBundleFromRelease, verifyBundle,
  type ArchiveRecord, type BuiltBundle, type BuiltRelease, type BundleManifest, type VerifiedBundle,
} from './distribution.js';
export { writeArchive, type Files } from './zip.js';
export { MAX_IDEA_BYTES } from './text.js';
export { MAX_ARCHIVE_BYTES } from './zip.js';

import { readArchive as read } from './zip.js';
/** Read an archive as in-memory files. Never extracts to a filesystem. */
export function readArchive(bytes: Uint8Array): Map<string, Uint8Array> {
  return read(bytes);
}
