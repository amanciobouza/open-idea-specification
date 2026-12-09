# OIS 1.0 standalone conformance — working draft

This document proposes the distribution profile for OIS 1.0. It is not a
release or a change to the [published 0.1 format](../OIS-v0.1.md). The
development SDKs can read and write the 1.0 working draft when explicitly
selected; `ois_version: 0.1.0` remains the default. The words
MUST, SHOULD and MAY below describe the proposed requirements for 1.0.

## Scope and versioning

- This profile covers standalone Markdown, release ZIPs and offline bundles.
  No registry, MCP server or hosted service is required.
- Markdown remains the primary artifact. The metadata, license identifiers,
  exact dependency versions, bindings and `(id, version)` identity semantics
  carry forward from 0.1, except that new 1.0 documents use
  `ois_version: "1.0.0"` and use the [draft metadata schema](../ois/schemas/v1.0/idea.schema.json).
  The idea's `version` is independent of `ois_version`.
- A release's lockfile has the same `ois_version` as its own `IDEA.md`. The
  outer bundle manifest has the same `ois_version` as its root release.
  Format versions MUST be checked before interpreting version-specific fields.
  Readers MUST NOT silently interpret an unknown version as a supported one.
- A 1.0 reference SDK MUST keep a 0.1 read and verification path. A 1.0
  package MAY depend on a 0.1 release that the reader can verify; an enclosed
  0.1 release keeps its own lockfile and archive bytes. To preserve
  compatibility with 0.1 readers, a 1.0 reader MUST reject edges from a 0.1
  parent to a newer-format child. The format selector is not part of the
  dependency key.
- Drafts can be explicitly migrated by updating the format marker and
  regenerating the lockfile with the 1.0 tools. A migration of already
  published content requires a new idea version and new release digest. It
  MUST NOT rewrite an existing release or recalculate its recorded digest.

## Lockfile and bundle manifest

Parse `idea.lock.yaml` and `bundle.yaml` as UTF-8: one JSON-compatible YAML 1.2
mapping, with string keys and no duplicates, aliases, anchors, merge keys,
explicit tags or non-finite values. JSON text is permitted. The schemas
describe the parsed data model; they do not make a YAML parser safe.

| Document | Structural schema | Checks beyond the schema |
| --- | --- | --- |
| `idea.lock.yaml` | [Lockfile](../ois/schemas/v1.0/lockfile.schema.json) | Root matches `IDEA.md`. Package records cover exactly the transitive dependencies, once per ID, sorted by ID. Each record's exact version, digest and outgoing edges agree with the release; edges are sorted by unique alias. The root has no digest in its own lockfile. |
| `bundle.yaml` | [Bundle manifest](../ois/schemas/v1.0/bundle.schema.json) | Root identity matches the enclosed root. Each dependency path is exactly `packages/<record.sha256>.zip`. Paths and IDs are unique, with no undeclared members or unreachable releases. Enclosed ZIP bytes match the digests and the root lock agrees with the graph. |

Schema validation MUST check URI format in addition to the patterns. The
resolver MUST also require an HTTPS host. Compare IDs and aliases as written;
sorting uses ascending ASCII code-unit order. No version substitution,
case normalization or URI normalization. Writers SHOULD order bundle package
records by ID for reproducibility; manifest array order is not a validity
rule. Archive opacity is independent of how a writer serializes its manifest.
The shared [schema fixtures](../tests/fixtures/v1-profile-schemas.json)
exercise structural validation only; their placeholder digests are not
verification evidence. The [path fixtures](../tests/fixtures/v1-profile-paths.json)
exercise shared behavior of the reference ZIP writers and readers.
Shared [version fixtures](../tests/fixtures/v1-version-cases.json) check
dispatch, supported dependencies and rejection of conflicting envelope versions.

Published releases with dependencies MUST include a lockfile. A supplied
lockfile is checked even when there are no dependencies. Root dependency
edges come from root metadata. The resolver verifies a dependency against
trusted release metadata or an already trusted lock **before parsing its
ZIP**. A bundle may be verified without an independent outer digest, but then
the result establishes internal consistency only. Valid bytes and contracts
are not proof of authorship, suitability or redistribution rights.

## ZIP interoperability

The release and enclosing bundle use single-disk ZIP32 with STORED (0) or
raw DEFLATE (8) entries. Readers MUST support both methods; writers need only
emit one. A local record and central record MUST agree on filename bytes,
compression, flags, CRC-32 and sizes, allowing zero local CRC/size
placeholders only with a matching ZIP32 data descriptor. Descriptors with or
without the optional signature are permitted. Readers MUST verify CRC and the
exact expanded size, reject overlapping, undeclared or gapped local records,
and reject truncated or inconsistent headers and streams. Archive comments
do not affect semantics. ZIP64, encryption, split archives and extra fields
that override paths or encode links are not part of this profile.

Names are case-sensitive for lookup. ASCII names may omit the UTF-8 flag;
non-ASCII names MUST be valid UTF-8 with the flag set. Files and directory
prefixes MUST NOT collide under Unicode default full case folding (no locale
or normalization). Empty, `.` and `..` segments, absolute paths, backslashes,
colons, ASCII control characters, and links or special files are forbidden.
Directories may be implied; explicit directory entries use a single trailing
slash and are empty. An explicit file cannot be a directory prefix. Packages
are processed as data; conformance does not require extraction to a host
filesystem. The Unicode data version and cross-platform filename policy
must be pinned and tested before the release candidate.

“Canonical ZIP” means the exact bytes distributed for one release, **not** a
unique encoding every ZIP writer must produce. A bundle MUST copy each
published archive byte-for-byte. Do not re-encode a published root or replace
enclosed archives with separately downloaded or regenerated bytes.

## Proposed interoperable bounds

The values below are based on the reference SDK limits, not on the maximum
capacity of ZIP. They are limits for the standalone profile; a deployment may
apply lower ingress limits and report a resource-limit failure rather than
claim the document is structurally invalid.

| Scope | Bound |
| --- | --- |
| One ZIP | 32 MiB on disk, 32 MiB total expanded bytes, 1,000 entries |
| Paths | 4,096 UTF-8 bytes and 64 segments per path; 256 KiB total explicit path bytes per ZIP |
| `IDEA.md` and parsed YAML | 4 MiB Markdown; 1,000,000 UTF-8 bytes per YAML document, 40 container levels, 100,000 nodes, 8,192 items per sequence |
| Dependency graph | 128 distinct dependencies, 32 dependency levels, 4,096 edges total and 512 dependency entries per package |
| Aggregate budget | 32 MiB cumulative release ZIP bytes and 64 MiB / 8,000 entries cumulative expansion; include outer-bundle expansion and entries but do not count its compressed bytes again as release bytes |

Count expanded bytes before allocating or decompressing; verify the actual
output against the declared size. Keep shipping bytes and parsing limits
separate from network policy, download limits and timeouts. Never execute
content. Unknown or insufficient rights MUST be surfaced to the redistributor;
the format does not automate legal clearance.

## Before a release candidate

- Review and freeze the 1.0 schemas and the version-dispatch implementation.
  Add end-to-end migration fixtures for existing drafts and published releases.
- Pin the Unicode case-folding behavior and resolve the BCP 47 validation
  policy. Add shared archive fixtures for header/descriptor boundaries,
  aggregate limits, mixed graphs and exact byte preservation.
- Document the 1.x compatibility and change policy; run an independent
  security review and bounded fuzzing of parser and graph inputs.
- Exercise the RC with an external pilot; verify all required CI on the
  candidate commit before publishing a stable release.
