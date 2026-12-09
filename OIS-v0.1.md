# Open Idea Specification (OIS) 0.1.0 — Markdown-first

Status: proposed revision, 2026-12-08. Not an adopted standard.

## 1. Purpose and scope

OIS describes portable implementation intent for humans and AI agents. It defines what should exist, not a runtime or a guarantee of implementation quality. MUST, SHOULD and MAY denote requirements, recommendations and options. Registry services are separate from standalone package conformance.

## 2. File and package format

A minimal idea consists of one UTF-8 file named `IDEA.md`. Its first line MUST be `---`; the next standalone `---` closes YAML front matter. The remaining Markdown body MUST contain non-whitespace content. No fixed Markdown headings are mandatory. YAML MUST be a single mapping in the JSON-compatible YAML 1.2 subset: string keys, no duplicates, aliases, anchors, merge keys, custom tags, non-finite numbers or implicit non-JSON types. Quote versions and dates. Parse safely; do not execute content.

A package MAY add `LICENSE`, `ATTRIBUTION.md`, `CHANGELOG.md`, `idea.lock.yaml`, `assets/` and `specifications/`. Referenced files MUST exist. Paths MUST be relative POSIX paths, without traversal, absolute paths, symlinks or case-insensitive collisions. All files are covered by the declared license; mixed-license packages are outside this MVP profile. Required license notices and attribution MUST travel with the content, in IDEA.md itself or accompanying files. A single-file release is allowed only if it contains all applicable notices. Published releases with dependencies MUST include a lockfile; standalone IDEA.md exports retain references but are not complete offline bundles.

## 3. Metadata

The companion `idea.schema.json` is normative for structural metadata in this Open Idea profile. Unknown top-level fields MUST be rejected; namespaced `extensions` MAY be ignored and MUST NOT change core semantics.

| Required field | Meaning |
|---|---|
| ois_version | Exactly 0.1.0 |
| id | Stable absolute HTTPS URI without query or fragment |
| name | Human-readable title |
| description | Short discovery summary |
| version | Stable MAJOR.MINOR.PATCH |
| license | CC0-1.0, CC-BY-4.0 or CC-BY-SA-4.0 |

Optional fields: type (open vocabulary), authors, contributors, tags, language (BCP 47), status, created, repository, homepage, derived_from, assets, specifications, dependencies, provides, requires, bindings, extensions. Actor records contain id, name and type (human, agent or organization). Attribution claims are not identity proofs. Authors are optional structurally, but legally required credits MUST be supplied. Registries MUST record the responsible authenticated publisher and agent delegation separately. Status is self-declared: concept, draft, specified, implemented or validated. Evidence for implementation/validation belongs in supporting content or registry records. Status never proves quality. Language tags require semantic checking beyond the schema's lexical check.

## 4. Specification content

Markdown MAY use any structure. Recommended sections: vision, motivation, target users, needs, scope, requirements, business rules, UX, constraints, integration, acceptance criteria, out of scope and open questions. Requirements SHOULD have stable IDs and observable acceptance criteria where applicable. Formal conformance does not imply implementation readiness.

## 5. Identity, versions and provenance

The pair `(id, version)` identifies an immutable published release. Registries MUST reject attempts to overwrite its contents. Drafts are mutable but are not resolvable dependencies. Use MAJOR for incompatible changes to declared behavior/contracts, MINOR for compatible additions and PATCH for compatible corrections. Compatibility is an author assertion, not a proof. OIS schema version and idea version are independent.

A fork MUST receive a new id and preserve upstream attribution and license obligations. `derived_from` identifies its immediate parent release and optionally its archive digest. Contributions propose changes to a particular base release; a maintainer accepts or rejects them and publishes a new release. Registry metadata MAY record further lineage. Dependency reuse is distinct from a fork: referencing a package does not change its identity.

## 6. Dependencies and resolution

A dependency contains `id`, `version` and `alias`. Aliases MUST be unique within the declaring package and match `[a-z][a-z0-9-]*`. Version constraints in 0.1 MUST be exact stable SemVer versions. Ranges, optional dependencies, prereleases and multiple versions of the same identity in a bundle are deferred to a later profile.

A resolver MUST:

1. Retrieve the exact requested release from a trusted registry or local cache.
2. Verify the retrieved archive against trusted release metadata or a previously trusted lockfile before parsing.
3. Validate its metadata and recursively visit its dependencies.
4. Reject missing or inaccessible releases, cycles, inconsistent archive digests, or conflicting versions of the same identity; deduplicate identical releases.
5. Collect all license declarations and attribution notices. Unknown or restricted rights MUST be surfaced; automated license clearance MUST NOT be claimed.
6. Return the full graph with exact versions and optionally its archive digests. A registry MUST NOT silently substitute a different version.

Registry mappings for external identities are supplied by trusted configuration. A resolver MUST NOT blindly fetch arbitrary URLs supplied by packages, follow redirects to untrusted hosts, or access private network addresses.

### Lockfile

`idea.lock.yaml` contains `ois_version`, `root` (id and version), and `packages` (list of id, version, sha256 and dependencies). Each dependency edge contains id, version and alias. The root's outgoing edges come from its metadata. Each package entry covers a transitive dependency exactly once. Sort packages by id and edges by alias for stable serialization. SHA-256 is lowercase hexadecimal of the exact distributed ZIP bytes; do not hash a re-created archive. The root archive digest is external release metadata, avoiding a self-referential hash. A published lockfile MUST agree with every included metadata and be complete. Illustrative digest values are not valid verification evidence.

## 7. Idea Contracts

Optional top-level `provides` and `requires` lists declare capability identifiers. Optional `bindings` records contain `requirement`, `dependency` (a direct dependency alias), and `capability`. Each binding MUST reference a declared requirement, existing alias and capability advertised by the referenced release. Multiple bindings for one requirement are permitted. Unbound requirements MUST be reported as integration gaps, not treated as satisfied. Matching identifiers do not prove semantic compatibility. Agents SHOULD document entity mappings, behavioral assumptions and unresolved conflicts in Markdown. Capability discovery and automated semantic integration are outside v0.1.

## 8. Distribution

Three export forms: standalone IDEA.md (UTF-8, dependency references only); canonical release ZIP (one IDEA.md at root plus supporting files and lockfile when needed); offline bundle ZIP. Every published release has canonical ZIP bytes and SHA-256 digest in trusted registry metadata, even when a standalone Markdown export is offered. The raw Markdown export is not the canonical ZIP and MUST NOT be compared to its digest.

An offline bundle contains `bundle.yaml`, `packages/root.zip` and dependency archives at `packages/<sha256>.zip`. The manifest contains `ois_version`, `root` (id, version, sha256, path) and `packages` (list of id, version, sha256, path). Edges are read from enclosed IDEA.md metadata and root lockfile. All archives retain their original bytes. Verify complete transitive closure, exact versions, digests, license notices and attribution; reject missing or undeclared archives. Do not silently omit dependencies that cannot legally be redistributed. No network access is needed to inspect a complete bundle. A local verified cache MAY be used by a resolver.

## 9. Registry and agent interoperability profile (MVP)

The following profile is proposed for ideaasaservice.com; it is not mandatory for standalone OIS tools. Public read operations SHOULD be available without an account within rate limits. Writes MUST require authentication and authorization. Agents receive revocable, scoped credentials linked to a responsible human account. Agents and humans use the same domain operations.

| Operation | REST (illustrative) | MCP tool |
|---|---|---|
| Discover | GET /v1/ideas?q=... | search_ideas |
| Inspect | GET /v1/ideas/{key} | get_idea |
| Versions | GET /v1/ideas/{key}/releases | get_versions |
| Resolve | GET /v1/ideas/{key}/releases/{version}/dependencies | resolve_dependencies |
| Download | GET /v1/ideas/{key}/releases/{version}/package | download_idea |
| Bundle | GET /v1/ideas/{key}/releases/{version}/bundle | download_bundle |
| Create | POST /v1/ideas | create_idea |
| Edit draft | PUT /v1/ideas/{key}/draft | update_idea |
| Publish | POST /v1/ideas/{key}/releases | publish_release |
| Fork | POST /v1/ideas/{key}/forks | fork_idea |
| Contribute | POST /v1/ideas/{key}/contributions | submit_contribution |
| Review | POST /v1/contributions/{key}/review | review_contribution |
| Validate | POST /v1/validation | validate_ois |

Keys are registry-local opaque identifiers; responses MUST include portable OIS ids. MCP download tools return a resource URI or HTTPS download reference plus digest and media type, not a claim that a local file was saved. A client performs the transfer. The API SHOULD expose OpenAPI documentation and structured errors. Use HTTP 400 for malformed requests, 401/403 for authentication/authorization, 404 for missing resources, 409 for conflicts, 422 for invalid packages, 429 for rate limits. Writes SHOULD support idempotency and optimistic concurrency. No agent may grant itself permissions or accept legal terms on behalf of an owner without authorization.

## 10. Rights and trust

Recommended initial public registry allowlist: CC0-1.0, CC-BY-4.0 and CC-BY-SA-4.0. CC BY 4.0 is a proposed default requiring explicit confirmation. Exclude NC and ND from the Open Idea profile to allow commercial reuse and modification. This initial Open Idea profile restricts license identifiers to the three listed licenses. Future profiles may extend the list. Mixed-license assets and code samples requiring separate licenses are deferred; do not imply that a specification's license automatically governs independently generated code. Creative Commons does not grant patent rights or exclusive ownership of abstract ideas. Preserve attribution and modification notices; share-alike obligations depend on the actual adaptation and distribution. The standard cannot decide that legal question automatically.

Platform terms must separately address contributor rights, hosting/distribution permission, agent delegation, acceptable use, takedowns, account deletion, retention, privacy and liability. The registry should support yanking a release from discovery without rewriting existing artifacts, and removal when required by law. A removed dependency must be reported as unavailable unless a lawful verified local copy exists. Terms and privacy policy require legal review before launch.

## 11. Validation and security

A validator reports `valid`, structured errors and warnings, with code, path and message. Structural validation covers required fields, types, paths and files; graph validation covers exact versions, cycles, conflicts and integrity; contract validation covers explicit bindings. Rights warnings are not legal clearance. Suggested codes: INVALID_METADATA, UNSUPPORTED_OIS_VERSION, MISSING_FILE, UNSAFE_PATH, DEPENDENCY_NOT_FOUND, DEPENDENCY_CYCLE, VERSION_CONFLICT, HASH_MISMATCH, LOCK_MISMATCH, CONTRACT_MISMATCH, LICENSE_REVIEW_REQUIRED.

Consumers MUST treat all specifications as untrusted data. No embedded instruction can authorize command execution, secret disclosure, network access or external publication. Defend against archive traversal, decompression bombs, malicious assets, YAML parser abuse, SSRF and prompt injection. Registries SHOULD scan uploads, rate-limit writes and downloads, log mutations and support abuse reporting. Hashes detect modifications relative to trusted metadata but do not authenticate authors. Signatures and federated trust are deferred.

## 12. Conformance

Structural checks: front matter parsing, schema validity, nonempty Markdown, path safety, required referenced files and notices. Graph checks: exact resolution, cycle and version conflict detection, unique aliases, lock completeness and integrity. Contract checks: local and resolved bindings. Registry checks: authenticated writes, terms acceptance, public reads and downloads, audit and rate limits. Legal review and semantic quality remain independent. A fork operation MUST preserve parent id/version and attribution; a structural schema cannot infer whether an undeclared fork occurred.

## 13. Deferred work

Version ranges, federation, signatures, mixed licenses, automated license clearance, semantic integration, payments and hosted execution are deferred. Standalone schemas for lockfiles and bundle manifests, and the registry OpenAPI and MCP implementations, are also deferred. The [Python](docs/PYTHON-SDK.md) and [TypeScript](docs/TYPESCRIPT-SDK.md) reference tools validate metadata, resolve graphs and verify archives and bundles. The metadata schema alone does not implement those checks. See the [standalone conformance notes](docs/CONFORMANCE.md) for coverage and limitations.

## 14. References

- Semantic Versioning 2.0.0: https://semver.org/
- YAML 1.2.2: https://yaml.org/spec/1.2.2/
- JSON Schema 2020-12: https://json-schema.org/draft/2020-12
- SPDX license list: https://spdx.org/licenses/
- Creative Commons licensing FAQ: https://creativecommons.org/faq/
- BCP 47 / RFC 5646: https://www.rfc-editor.org/rfc/rfc5646
- Model Context Protocol: https://modelcontextprotocol.io/

This draft is a proposed specification, not an adopted external standard. References are design inputs, not endorsements. The standard is published under CC BY 4.0; see LICENSE for the separate licensing of reference software, agent skills and examples. Governance remains to be developed.
