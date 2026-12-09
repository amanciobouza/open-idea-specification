# TypeScript reference SDK (experimental)

The Apache-2.0 SDK in `sdk/typescript` implements the [OIS v0.1 draft](../OIS-v0.1.md)
and provides experimental support for the [1.0 working draft](OIS-1.0-CONFORMANCE.md).
The build compiles the repository's JSON Schema 2020-12 files into standalone
validators and bundles an ESM library. The library uses byte arrays, Web Crypto and
standard Web APIs; it does not need Node compatibility flags, the filesystem, a
registry, or runtime schema compilation. The Node CLI and build tools are separate.

## Build and test

Use Node.js 22.12+ and Python 3.10+. CI tests the SDK with Node 24 and Python 3.12.
From the repository root, with a Python virtual environment activated:

```bash
python -m pip install -e .
python -m unittest discover -s tests -v
cd sdk/typescript
npm ci
npm test
```

Use `PYTHON` to select another Python executable for the interoperability test.
`npm test` builds the SDK, runs the shared conformance fixtures and TypeScript
tests, verifies transitive bundles in both directions with Python, and executes
the built SDK in Cloudflare's local `workerd` runtime via Miniflare. No cloud
account or deployment is involved. The package is private and unpublished.
`npm run build` emits `dist/index.js`, TypeScript declarations, the Apache-2.0
license and notices for the bundled third-party code.

## API

Import the local package after building, or import `dist/index.js` directly:

```ts
import { createBundle, releaseKey, validate, verifyBundle } from './sdk/typescript/dist/index.js';
import type { Files, TrustedRelease } from './sdk/typescript/dist/index.js';

async function exportIdea(source: Files, verifiedCache: ReadonlyMap<string, TrustedRelease>) {
  const report = validate(source);
  if (!report.valid) return report;

  const bundle = await createBundle(source, exact => verifiedCache.get(releaseKey(exact)));
  await verifyBundle(bundle.bytes, bundle.sha256);
  return bundle;
}
```

- `parseIdea(bytes)` returns metadata and the original Markdown body; `validate(bytes)`
  returns structured diagnostics. `readPackage(files)` and `validate(files)` also
  check referenced files in a `ReadonlyMap<string, Uint8Array>`. Schema diagnostic
  paths are JSON Pointers; archive and graph diagnostics use the relevant file or ID.
- `OIS_VERSION` remains `0.1.0`. To test the 1.0 working draft, explicitly use
  `ois_version: "1.0.0"` in `IDEA.md` (`OIS_VERSION_1_0`). The SDK dispatches by
  the document's marker. A root's lock and bundle manifest follow its format,
  and any verified 0.1 dependencies in a 1.0 bundle retain their original bytes.
- `resolve(files, trustedFetch)` returns metadata, the transitive releases keyed by
  `releaseKey({ id, version })`, a sorted lockfile object, and warnings. Fetch
  callbacks receive only the exact ID/version and may be synchronous or async.
  Return `undefined` if a release is unavailable, or `{ bytes, sha256 }` where
  `sha256` is the expected lowercase digest from trusted release metadata or a
  previously trusted lock. Do not derive the expected digest from the freshly
  fetched bytes. The SDK verifies it before reading the ZIP and never follows URLs.
- `createRelease` builds a root ZIP from draft files, generating the lockfile when
  needed. `verifyRelease` checks a published root against a trusted digest and
  validates its whole graph and lock. `createBundle` packages draft files and original
  dependency ZIPs in a deterministic offline bundle. `createBundleFromRelease(bytes,
  expectedSha256, trustedFetch)` verifies a published root and keeps its original ZIP
  bytes too. `verifyBundle` validates an
  offline bundle, with an optional independently trusted digest for the outer ZIP.
  New lockfiles and manifests are written as JSON, a subset of YAML 1.2.
- `readArchive` and `writeArchive` work on in-memory ZIPs. They do not extract
  files or interpret the content. `sha256` hashes exact bytes; the two SDKs need
  not generate identical new ZIPs for the same files.
- Validation does not execute or render idea content. Outside `validate`, input
  errors throw `OISError` with structured `errors` (`code`, `path`, `message`).
  Unbound requirements are warnings; an incorrect explicit binding is an error.

The Node adapter supports inspection only. Run it after building:

```bash
node sdk/typescript/cli.mjs validate examples/address-book/IDEA.md
node sdk/typescript/cli.mjs verify-bundle path/to/bundle.zip
```

## Trust and limits

- The caller controls registry/cache mappings, allowed hosts, redirects, timeouts,
  response size limits and cancellation. The SDK cannot constrain network calls
  or allocations made by a callback before it returns. A bundle's internal hashes
  cannot establish publisher authenticity on their own.
- The SDK preserves supplied rights and attribution notices as bytes (including
  those inside dependencies) and reports `LICENSE_REVIEW_REQUIRED`. It cannot
  infer which notices or rights are legally required, recognize all forms of
  attribution, clear redistribution, or prove contract compatibility.
- The in-memory ZIP subset reads stored or DEFLATE entries and writes stored ZIPs.
  It rejects ZIP64, split/encrypted archives, legacy non-ASCII names without the
  UTF-8 flag, link/path overrides and irregular local/central layouts. It does not
  translate POSIX paths for extraction on platforms with additional restrictions.
- Limits include 4 MiB for `IDEA.md`, 1,000,000 bytes and 40 levels for YAML, and
  32 MiB of ZIP bytes or expansion and 1,000 entries per ZIP. There are additional
  bounds on path length/depth, YAML nodes, metadata arrays and language tags.
  A graph is limited to 128 dependencies, 32 dependency levels and 4,096 edges,
  with cumulative limits of 32 MiB for release ZIPs and 64 MiB / 8,000 entries for
  expansion (including the outer bundle when present). These are SDK resource
  limits, not changes to the wire format or guarantees of a particular Worker plan's
  capacity. Set tighter limits at public ingress if necessary.
- BCP 47 grammar is checked within the normative schema's lexical profile;
  IANA registry membership is not checked offline. Neither SDK normalizes IDs
  or versions. See [standalone conformance](CONFORMANCE.md) for the shared checks.

### Specification follow-up proposals (not implemented)

The 0.1 Markdown and schema are unchanged. For the 1.0 review:

- Decide whether the schema should admit private-use-only and grandfathered
  language tags that its current pattern excludes, and define what an offline
  BCP 47 registry check should require.
- Define a normative interoperable ZIP feature baseline and resource profiles.
  The current readers share a bounded stored/DEFLATE profile; its limits are SDK
  policy, not normative ZIP requirements.
- Specify machine-readable notice/attribution expectations if automated
  structural checking is desired; free-form notices remain valid under v0.1.
