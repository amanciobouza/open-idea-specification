# OIS 1.x compatibility policy — proposal

This policy takes effect with a stable OIS 1.0 release. The current 1.0
working draft and release candidates may still change. The published 0.1
preview is not a promise of 1.x compatibility.

## Stable standalone exchange

- `ois_version: "1.0.0"` identifies the baseline 1.x standalone format.
  A tool's release number and an idea's `version` are independent of that
  marker. Updating an SDK MUST NOT silently rewrite it or select a new
  format when reading an existing file.
- A standalone 1.x reader MUST accept baseline 1.0 artifacts that conform
  to the schemas, semantic rules and interoperable bounds in the
  [conformance profile](OIS-1.0-CONFORMANCE.md). The baseline remains
  available for writing and verification throughout 1.x. Keep the documented
  0.1 read path and never modify the bytes of an existing release.
- The public wire contract includes metadata, lockfiles, bundle manifests,
  exact dependency and digest rules, ZIP structure and paths, pinned Unicode
  folding, language syntax, and what is required for successful verification.
  It does not include ZIP byte equality between different writers, identical
  wording or order of diagnostics, registry endpoints, or SDK-internal APIs.
- A release is treated as immutable once published. Fix content by publishing
  a new idea version and digest; never repack an existing one under the old
  identity or pretend the old digest represents the new bytes.

## Changes within 1.x

| Change | Allowed in the 1.x baseline? |
| --- | --- |
| Clarification or fix that brings a tool into alignment with an existing requirement | Yes; add a regression fixture. |
| SDK API additions, documentation, or opt-in capabilities that do not change baseline data or its meaning | Yes; document how to use the baseline and what is optional. |
| A namespaced metadata extension | Yes, if a reader can ignore it without changing the interpretation or validation of core fields. |
| New core fields, changed accepted licenses, relaxed or narrowed grammar, changed Unicode folding, or new mandatory ZIP features | Not under the existing baseline marker. Older 1.0 readers may reject such artifacts or interpret them differently. A separately specified and explicitly selected profile must preserve the baseline; breaking replacements require a new major version and migration guidance. |

Do not rely on readers silently accepting unknown fields or future markers.
Keep profile changes explicit and fail closed on unsupported formats.
Deployment limits, revoked trust and restricted content can prevent processing
an otherwise conforming artifact. Report the reason separately from format
invalidity. If an urgent security issue requires stricter processing, explain
the affected inputs and recovery options in a security advisory; do not disguise
a wire-format change as a patch. Report security issues using [SECURITY](../SECURITY.md).

## How changes are reviewed

1. Discuss a normative change in a public issue with its rationale, compatibility
   impact and examples, unless it is a private security report.
2. A proposed change must update relevant schemas and positive/negative
   fixtures. Check both reference SDKs, offline bundle interoperability,
   and applicable 0.1 behavior. A code-only change does not revise the spec.
3. The maintainer records the decision and its compatibility impact in the
   merged change and release notes. Don't publish from an unreviewed candidate.

Before a stable 1.0 release, freeze the baseline, complete an independent
security review, pass the checks on the candidate commit and exercise the
candidate with an external pilot. Record what was reviewed and tested in
the release notes without exposing private security details or pilot data.
