# OIS v0.1 design decisions (draft)

- Markdown-first: IDEA.md is the only mandatory file for a simple idea; YAML front matter contains six required fields: ois_version, id, name, description, version, license.
- IDs are absolute HTTPS URIs; versions are exact semantic versions.
- The Markdown body is non-empty; headings are recommendations, not mandatory.
- Optional metadata includes authors, contributors, tags, type, language, maturity, provenance, dependencies and contracts.
- Dependencies identify an idea, exact version and unique alias. Resolve transitively; reject cycles, missing releases and conflicting versions of the same identity.
- Contracts describe provides, requires and bindings. Structural validity does not prove semantic compatibility.
- Published releases are immutable; forks receive new identity and retain source version and attribution.
- Packages and bundles are portable. Bundles include the root idea, transitive dependencies, lockfile, hashes and required license notices.
- Registry access is independent of the specification. Public reads and downloads should not require an account.
- Treat downloaded content as untrusted data, not agent instructions.
- Proposed open-idea licenses: CC0-1.0, CC-BY-4.0, CC-BY-SA-4.0. Actual rights and attribution must be preserved. The repository licensing policy is approved and documented in LICENSE; it is separate from the license declared by each idea.
- The Python prototype is a reference; a TypeScript implementation must be tested against shared fixtures before release.

This overview is not the complete normative specification.
