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

## Trust and limitations

The local cache index must be trusted. No network retrieval, remote publication, fork workflow, REST or MCP implementation. Bundle verification establishes internal integrity, not publisher authenticity. The caller of the SDK resolver must provide a trusted fetch function. License/attribution and semantic quality are not automatically verified; review before distributing. This prototype does not claim full OIS conformance or production security. Archive size and entry limits are conservative; no network is used. Lockfile and bundle standalone JSON schemas remain deferred. Published archives should be preserved byte-for-byte; release/bundle currently build the root from local source and are intended for draft packaging, not rebundling a published root. Cache index updates are not concurrency-safe. The reference SDK is licensed under Apache-2.0. The standard and examples have separate licenses; see the repository LICENSE.

## Tests

`python -m unittest discover -s tests -v`
