# Security

OIS documents and packages are untrusted input. Never execute their contents.
Report vulnerabilities privately to the repository maintainer using GitHub private
vulnerability reporting if enabled, rather than publishing exploit details in
issues. Both SDKs enforce archive and graph limits and verify release digests
before parsing. This is not a production security audit. Callers must establish
digest provenance and enforce network policy, timeouts and ingress limits.
See [standalone conformance](docs/CONFORMANCE.md) for the trust boundaries.
