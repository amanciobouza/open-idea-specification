# OIS reference SDK 0.1.0 (prototype)

Python 3.10+, local/offline reference implementation of the proposed Markdown-first OIS standard. Install with `python -m pip install .` in a virtual environment. Alternatively run `python -m ois.cli` from this directory with the dependencies in `pyproject.toml` installed.

## Example

```bash
ois validate examples/address-book
ois release examples/address-book --output address.zip
# Copy the sha256 printed by release; only trust digests from a trusted source.
ois cache-add address.zip --sha256 <digest>
ois resolve examples/simple-crm
ois bundle examples/simple-crm --output crm-bundle.zip
ois verify-bundle crm-bundle.zip
```

Use `ois --help` for commands. Set `--cache PATH` before the subcommand. `pull` reads an exact release from the local cache using a full HTTPS idea ID and `--version`. `tree` outputs the graph as JSON, not an ASCII tree. `init` requires a globally unique HTTPS `--id`. Use dedicated package directories; local packaging includes all regular files under the source directory, so do not place secrets or output ZIPs there. Output files are not overwritten. 

Use `ois verify-release release.zip --sha256 <trusted-digest>` to check a
published root and its cached dependencies. `ois bundle release.zip --sha256
<trusted-digest> --output bundle.zip` preserves that root's exact ZIP bytes
instead of packaging a draft. `ois verify-bundle bundle.zip --sha256
<trusted-digest>` also checks an independently trusted outer digest.

The library `resolve(files, fetch)` callback receives the exact `(id, version)`
and must return `TrustedRelease(bytes, sha256)` or `None`. Raw archive bytes
are no longer accepted from this callback. The expected digest comes from
trusted release metadata or a previously trusted lock, not the downloaded bytes.
`verify_release` and `bundle_from_release` accept either a ZIP path or immutable
bytes. `validate` returns a structured result with `valid`, `errors` and
`warnings`; it accepts a path, an in-memory file mapping, or raw standalone
Markdown bytes. Paths to `IDEA.md` are evaluated in their containing package
directory. For validation failures, the CLI exits nonzero and prints diagnostics
with `code`, `path` and `message`.

### Try the 1.0 working draft

In the development checkout, create a draft with `ois init my-idea --id
https://example.org/ideas/my-idea --ois-version 1.0.0`. Omitting the option
continues to create 0.1 documents. The SDK selects the format from `IDEA.md`;
generated locks and bundle manifests follow the root format. A 1.0 draft may
use already published 0.1 dependencies without rewriting their archives, but
a 0.1 parent cannot use a 1.0 dependency. For a 0.1 draft migration, explicitly
change the format marker, remove the old lock from that draft and regenerate
it. To migrate a published idea, work in a new draft with a new idea version;
do not change an existing published archive. The 1.0 draft checks RFC 5646
syntax offline and shares the pinned ZIP path collision rules with TypeScript.
See the [1.0 working draft](OIS-1.0-CONFORMANCE.md).

## Trust and limitations

The local cache index and filesystem must be trusted. Use a dedicated cache
with a single writer, and do not package directories another user or process
can modify concurrently. A custom fetch callback must enforce its own host
policy, download size and timeouts before returning bytes to the SDK. The SDK
does not retrieve releases over the network, extract uploaded archives, or
implement the registry profile. See [standalone conformance](CONFORMANCE.md)
for covered checks and remaining trust, legal and interoperability limits.
The reference SDK is Apache-2.0; see the repository `LICENSE` for the separate
terms for specifications and examples.

## Tests

`python -m unittest discover -s tests -v`
