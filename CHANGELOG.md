# Changelog

## 1.0.0

- Defines the standalone 1.x baseline: Markdown-first idea documents,
  versioned metadata, lockfile and bundle schemas, an interoperable ZIP
  profile, and an explicit compatibility policy.
- The Python and TypeScript reference SDKs read and verify both formats.
  OIS 1.0 bundles can carry immutable 0.1 releases without changing their
  archive bytes. Exact versions and trusted digests are checked before ZIP
  parsing.
- Newly created documents use 1.0 by default in the Python CLI and the idea
  template. Existing documents are not rewritten. Use `--ois-version 0.1.0`
  to create an explicitly legacy draft.
- Both SDKs share Unicode 17.0.0 ZIP-path collision rules and validate
  RFC 5646 well-formedness offline without an IANA registry lookup. Neither
  normalizes archive names or author-supplied language tags.
- Scope: GitHub source release. No registry, commercial platform, npm or
  PyPI publication; redistribution rights still require human review.
