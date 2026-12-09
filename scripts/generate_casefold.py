"""Generate the shared data from a verified Unicode CaseFolding.txt file."""
import argparse
import hashlib
import json
from pathlib import Path

VERSION = '17.0.0'
SOURCE = f'https://www.unicode.org/Public/{VERSION}/ucd/CaseFolding.txt'
SHA256 = 'ff8d8fefbf123574205085d6714c36149eb946d717a0c585c27f0f4ef58c4183'
OUTPUT = Path(__file__).resolve().parents[1] / 'ois' / 'data' / 'unicode-casefold-17.0.0.json'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help=SOURCE)
    args = parser.parse_args()
    source = args.source.read_bytes()
    if hashlib.sha256(source).hexdigest() != SHA256:
        parser.error('not the pinned Unicode 17.0.0 CaseFolding.txt')
    full = {}
    for line in source.decode('utf-8').splitlines():
        row = line.split('#', 1)[0].strip()
        if not row:
            continue
        code, status, contents, _ = (field.strip() for field in row.split(';'))
        if status in ('C', 'F'):
            full[int(code, 16)] = ''.join(chr(int(part, 16)) for part in contents.split())
    result = {
        'unicode_version': VERSION, 'source': SOURCE, 'sha256': SHA256,
        'copyright': '© 2025 Unicode, Inc.', 'license': 'Unicode-3.0 (unicode-license-v3.txt)',
        'mappings': dict(sorted(full.items())),
    }
    OUTPUT.write_bytes((json.dumps(result, indent=2, ensure_ascii=True) + '\n').encode('ascii'))


if __name__ == '__main__':
    main()
