# Open Idea Specification (OIS) 1.0.0

This document specifies the standalone OIS 1.x baseline. The
[standalone conformance profile](docs/OIS-1.0-CONFORMANCE.md), the JSON
schemas linked below, and the [1.x compatibility policy](docs/COMPATIBILITY.md)
complete it. Before a public `v1.0.0` tag, treat this text as release preparation.

OIS describes portable implementation intent. It does not prescribe a
runtime, registry, hosting service, programming language, or commercial
platform. MUST, SHOULD and MAY express requirements, recommendations and
options.

## 1. Idea documents and packages

An idea has a UTF-8 `IDEA.md` with a first line `---`, a YAML front matter
mapping, a standalone closing `---`, and a nonblank Markdown body. No
Markdown headings are mandatory. A package may carry supporting files,
such as `LICENSE`, `ATTRIBUTION.md`, `CHANGELOG.md`, `assets/`,
`specifications/` and `idea.lock.yaml`. Referenced supporting files MUST
exist in a complete release. Use the profile's relative POSIX path rules.
An exported `IDEA.md` on its own may retain references; it is not an offline
bundle or a substitute for the distributed ZIP digest.

YAML front matter, lockfiles and manifests MUST be parsed as one mapping in
the JSON-compatible YAML 1.2 subset, with string keys, no duplicates, aliases,
anchors, merge keys, explicit tags or non-finite values. JSON syntax is valid
within these boundaries. Consumers MUST treat all content as data and MUST
NOT execute it. The conformance profile defines the precise archive and
resource bounds.

## 2. Metadata and identity

The normative [metadata schema](ois/schemas/v1.0/idea.schema.json) defines
field types, allowed values and shape. Required fields are `ois_version`
(`"1.0.0"`), `id` (an absolute HTTPS URI with a host, no query or fragment),
`name`, `description`, `version` (exact stable SemVer) and `license` (an open
license from the schema). Unknown top-level fields MUST be rejected.
Namespaced `extensions` MAY be ignored and MUST NOT change core semantics.
Apply the profile's offline RFC 5646 validation to `language`, if present.

The exact `(id, version)` pair identifies an immutable published release.
`ois_version` is the wire format marker, not a component of identity.
Differing formats do not permit reusing the same pair with changed bytes.
Do not normalize an ID when comparing it. Publish a new idea version for
revisions: MAJOR for incompatible declared behavior or contracts, MINOR for
compatible additions, PATCH for compatible corrections. Unpublished drafts
do not satisfy dependencies.

A fork MUST use a new ID, record the immediate parent's ID and version in
`derived_from`, and preserve applicable upstream attribution and license
obligations. Declared actors and status do not establish authenticity,
authorization, legal clearance, or implementation quality.

## 3. Dependencies and contracts

A dependency uses an exact stable idea version, never a range or prerelease.
Each dependency has a unique alias within its declaring package. A resolver
MUST obtain the exact release from a trusted source, verify its SHA-256
against trusted release metadata or a trusted lock **before parsing the ZIP**,
and resolve the entire transitive graph. It MUST reject unavailable releases,
cycles, mismatched digests or identities, and conflicting versions of the
same idea. Deduplicate identical releases. Idea IDs are identifiers, not
permission to fetch arbitrary addresses.

A capability binding MUST name a declared requirement, an alias of a
direct dependency, and a capability that dependency actually advertises.
Unbound requirements MUST be reported as integration gaps; matching names
do not prove semantic compatibility.

## 4. Releases, locks and bundles

An exact release ZIP contains `IDEA.md` at its root and includes applicable
supporting files and notices. A published release with dependencies MUST
include an `idea.lock.yaml` conforming to the
[lockfile schema](ois/schemas/v1.0/lockfile.schema.json) and the profile's
graph checks. A lock uses the format of the release that carries it; the
root's own digest is external, not embedded in its own lock.

A bundle consists of `bundle.yaml`, `packages/root.zip` and the declared
dependency ZIPs. The [bundle schema](ois/schemas/v1.0/bundle.schema.json)
defines its structure; the conformance profile defines identity, closure,
path and digest checks. Every enclosed release ZIP MUST be copied without
modification. The bundle format follows its root's format. A 1.0 reader can
verify legacy 0.1 archives under the profile's compatibility rules; a 0.1
package cannot depend on a newer-format release.

## 5. Rights, trust and diagnostics

Applicable notices and attribution MUST travel with redistributed ideas,
including dependencies. A resolver MUST make declared licenses and enclosed
notice bytes available for review and surface unresolved rights questions.
Never silently omit a required dependency. Validation is not legal
clearance. Bundle checks without an independently trusted outer digest
establish internal consistency only, not publisher identity.

Validators report whether the relevant checks passed, with structured
diagnostics containing at least a code, path and message. A structurally
valid idea need not be complete, implementable, or secure. See
[SECURITY](SECURITY.md) for reporting security concerns and [LICENSE](LICENSE)
for the separate terms covering this specification and reference software.
