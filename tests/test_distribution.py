import json
import tempfile
import unittest
from pathlib import Path

from ois.core import (
    OISError, TrustedRelease, bundle, bundle_from_release, digest, identity, read_zip, release,
    resolve, verify_bundle, verify_release, zip_bytes,
)

BASE = Path(__file__).resolve().parents[1]
BUNDLE_CASES = json.loads((BASE / 'tests/fixtures/bundle-cases.json').read_text(encoding='utf-8'))


def source(name, dependencies=None, ois_version='0.1.0'):
    meta = {'ois_version': ois_version, 'id': f'https://example.org/{name}', 'version': '1.0.0',
            'name': name, 'description': 'Example', 'license': 'CC0-1.0'}
    if dependencies:
        meta['dependencies'] = [dict(id=f'https://example.org/{d}', version='1.0.0', alias=f'd-{d}') for d in dependencies]
    return {'IDEA.md': f'---\n{json.dumps(meta)}\n---\n# Example\n'.encode()}


def trusted(files):
    data = zip_bytes(files)
    return TrustedRelease(data, digest(data))


class DistributionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = Path(tmp.name)
        leaf, m, _, _ = release(BASE / 'examples/address-book', self.cache)
        sha = digest(leaf)
        (self.cache / (sha + '.zip')).write_bytes(leaf)
        (self.cache / 'index.json').write_text(json.dumps([dict(identity(m), sha256=sha)]), encoding='utf-8')
        self.fetch = lambda k: TrustedRelease(leaf, sha) if k == (m['id'], m['version']) else None
        self.original_bundle, _ = bundle(BASE / 'examples/simple-crm', self.cache)

    def test_shared_bundles(self):
        for case in BUNDLE_CASES:
            with self.subTest(case=case['name']):
                files = read_zip(self.original_bundle)
                manifest = json.loads(files['bundle.yaml'])
                first = manifest['packages'][0]
                operation = case['operation']
                if operation == 'missing':
                    del files[first['path']]
                elif operation == 'undeclared':
                    files['unexpected.txt'] = b'Unlisted'
                elif operation == 'duplicate':
                    manifest['packages'].append(first)
                elif operation == 'root-path':
                    manifest['root']['path'] = 'packages/other.zip'
                elif operation == 'mismatch':
                    files[first['path']] = b'Not the expected bytes'
                files['bundle.yaml'] = json.dumps(manifest).encode()
                data = zip_bytes(files)
                expected = '0' * 64 if operation == 'outer-digest' else digest(data)
                if 'error' in case:
                    with self.assertRaises(OISError) as result:
                        verify_bundle(data, expected)
                    self.assertEqual(result.exception.diagnostic['code'], case['error'])
                else:
                    self.assertEqual(verify_bundle(data, expected)['dependencies'], 1)

    def test_verification_before_parsing_and_published_root_lock(self):
        with self.assertRaisesRegex(OISError, '^HASH_MISMATCH:'):
            resolve(source('root', ['leaf']), lambda k: TrustedRelease(b'not a ZIP', '0' * 64))
        with self.assertRaisesRegex(OISError, '^INVALID_ARCHIVE:'):
            resolve(source('root', ['leaf']), lambda k: trusted(source('leaf')).bytes)
        draft = trusted(source('root', ['leaf']))
        with self.assertRaisesRegex(OISError, '^LOCK_MISMATCH:'):
            verify_release(*draft, lambda k: trusted(source('leaf')))

    def test_published_zip_is_preserved(self):
        files = read_zip(self.original_bundle)
        root = files['packages/root.zip']
        rebuilt, _ = bundle_from_release(root, digest(root), self.fetch)
        self.assertEqual(read_zip(rebuilt), files)
        self.assertIn('INTERNAL_INTEGRITY_ONLY', {w['code'] for w in verify_bundle(rebuilt)['warnings']})

    def test_graph_budget_stops_before_fetching_next_release(self):
        requests = []

        def fetch(k):
            name = k[0].rsplit('/', 1)[-1]
            requests.append(name)
            return trusted(source(name, [str(int(name) + 1)]))

        with self.assertRaisesRegex(OISError, '^SIZE_LIMIT:'):
            resolve(source('0', ['1']), fetch)
        self.assertEqual(len(requests), 32)

    def test_aggregate_expansion_is_bounded(self):
        root = source('root', ['a', 'b', 'c'])

        def fetch(k):
            files = source(k[0].rsplit('/', 1)[-1])
            files['asset'] = bytes(22 * 1024 * 1024)
            return trusted(files)

        with self.assertRaisesRegex(OISError, '^SIZE_LIMIT: Cumulative ZIP expansion'):
            resolve(root, fetch)
