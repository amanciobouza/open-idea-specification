# Standalone OIS 0.1 conformance

This covers the reference SDKs and the standalone format. The specification
remains a proposed revision. This is not a certification, a security audit, or
an implementation of the optional registry profile.

| Area | Covered by both SDKs | Limits of the check |
| --- | --- | --- |
| `IDEA.md` and package metadata | UTF-8, bounded JSON-compatible YAML, normative metadata schema, nonempty Markdown, fork identity, safe paths, referenced files and local bindings | Standalone Markdown can retain references without carrying the files. BCP 47 syntax is checked, but IANA registry membership and language-tag semantics are not. |
| Exact dependency graph | Trusted digest before ZIP parsing, identity and version checks, rejection of missing releases, cycles and version conflicts, deduplication, sorted locks, advertised capabilities and integration-gap warnings | The caller supplies the trusted digest and lookup policy. No network addresses are inferred from idea IDs. |
| Release and offline bundle | Required published locks, canonical bundle paths, exact closure, original archive bytes, trusted root digest and optional independently trusted bundle digest | Internal hashes do not prove publisher identity. Without an independent bundle digest the verifier reports internal integrity only. |
| ZIP safety | Stored or DEFLATE ZIPs in memory, matching local and central records, CRC and bounded expansion, path and entry limits, no extraction | ZIP64, encryption, split ZIPs, legacy non-ASCII names without the UTF-8 flag and link/path overrides are outside the SDK ZIP subset. The specification does not yet prescribe a full ZIP feature baseline. |
| Rights and provenance | Open-license identifiers, preservation of enclosed notice and attribution bytes, review warnings | A caller must confirm legally required notices, publisher identity, fork attribution and redistribution rights. Free-form Markdown does not let either SDK reliably infer missing credits or validate legal or semantic claims. |

Both SDKs cap each ZIP at 32 MiB compressed or expanded and 1,000 entries;
across a graph they cap cumulative release ZIP bytes at 32 MiB and total
expansion at 64 MiB / 8,000 entries including the outer bundle. Graph limits
are 128 dependencies, 32 levels and 4,096 edges. These are implementation
limits, not changes to the wire format. Apply stricter limits and caller-side
timeouts before exposing the tools to public traffic. Never execute idea content.

Both suites consume the [shared metadata](../tests/fixtures/idea-cases.json)
and [bundle](../tests/fixtures/bundle-cases.json) fixtures. The TypeScript suite
also checks cross-language bundle verification, preservation of a published
ZIP, and execution of the SDK inside `workerd`. Run both suites before
releasing; green tests do not establish production hardening or replace an
independent review. The registry, hosting and commercial platform are out of scope.

## Bounded generated tests

Both test suites also consume the same generated, offline corpus. Fixed
seeds produce small 0.1 and draft 1.0 Markdown documents, ZIP payloads and
acyclic dependency graphs. The tests check single-byte mutations, structured
rejection of invalid documents and truncated ZIPs, exact ZIP round trips, graph closure,
fetch deduplication, rejection of missing releases or wrong trusted digests,
and preservation of enclosed archive bytes. No input content is executed,
extracted to a host filesystem, or sent to a deployed service.

Run the normal SDK test commands to include the corpus. Use
`python -m tests.compat_corpus` to inspect the generated fixtures; a failed
test identifies its seed and sample. For a larger campaign, keep limits on
input size and iterations, and add minimized non-sensitive regressions as
fixtures. This suite is repeatable generative smoke coverage, not an
exhaustive fuzzer or an independent security audit.
