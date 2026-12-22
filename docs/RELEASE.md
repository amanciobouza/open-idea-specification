# OIS 1.0 release checklist

The stable release is a GitHub source release. npm, PyPI, a registry and
the commercial platform are not part of this release.

## Release-candidate evidence

- Confirm `v1.0.0-rc.1` is public as a GitHub prerelease and record its exact
  commit. Give the pilot team the tag, not a moving branch.
- Ask at least one external project to use an independently authored,
  non-sensitive idea. Have it read a 0.1 archive or build a 1.0 bundle with a
  legacy dependency, verify the bundle using the other SDK, and check at least
  one rejected input such as a wrong digest.
- Record the candidate tag, runtimes, origin of the expected digest, observed
  compatibility, and any friction. Sanitized reports may go to the
  [1.0 pilot tracking issue](https://github.com/amanciobouza/open-idea-specification/issues/9);
  sensitive evidence and security findings are private.
- Review all pilot findings. If a wire rule or parser behavior changes in
  response, cut another candidate for the affected cases. Do not treat
  local examples, CI, or the multi-agent demonstration as a completed
  external format pilot.

## Stable release gates

- Maintainer confirms the security review covered the candidate baseline and
  that no release-blocking findings remain. Keep sensitive details private;
  record the reviewed commit and scope, not exploit details.
- Approve the [1.0 specification](../OIS-v1.0.md), the conformance profile,
  schemas, and compatibility policy. Confirm pilot evidence and review the
  release-preparation PR. The 1.0 template and CLI default affect newly
  created ideas only; `--ois-version 0.1.0` keeps legacy creation available.
- Check that the exact commit on `main` has passing CI, the source builds
  both SDKs, and the wheel contains the schemas and applicable notices.
  The SDK package versions and release notes must agree with `v1.0.0`.
- Create a GitHub release draft pointing at that commit, then publish it as
  stable only after maintainer approval. Verify the public tag and release
  point at the reviewed commit. Leave `v0.1.0-preview.1` and RC tags unchanged.
