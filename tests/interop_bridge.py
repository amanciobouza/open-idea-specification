"""Build and verify real Python SDK artifacts for the TypeScript integration test."""
import json
import sys
from pathlib import Path

from ois.core import bundle, digest, identity, release, verify_bundle


def main():
    mode, target = sys.argv[1:]
    target = Path(target)
    if mode == "verify":
        print(json.dumps(verify_bundle(target)))
        return
    if mode != "build":
        raise ValueError("Expected build or verify")
    cache = target / "cache"
    cache.mkdir()
    index = []
    for name in ("leaf", "branch"):
        archive, meta, _, _ = release(target / name, cache)
        sha256 = digest(archive)
        (cache / (sha256 + ".zip")).write_bytes(archive)
        index.append(dict(identity(meta), sha256=sha256))
        (cache / "index.json").write_text(json.dumps(index), encoding="utf-8")
    archive, _ = bundle(target / "root", cache)
    (target / "python-bundle.zip").write_bytes(archive)
    print(json.dumps(index))


if __name__ == "__main__":
    main()
