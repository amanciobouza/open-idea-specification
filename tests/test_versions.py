import json
import unittest

from ois.core import (
    Budget, OISError, build_release, bundle_from_release, digest, identity,
    lock_for, metadata, read_zip, resolve, verify_bundle, verify_release, zip_bytes,
)

from tests.test_distribution import BASE, source, trusted

CASES = json.loads((BASE / 'tests/fixtures/v1-version-cases.json').read_text(encoding='utf-8'))


class FormatVersionTests(unittest.TestCase):
    def test_shared_format_cases(self):
        for case in CASES:
            with self.subTest(case=case['name']):
                if 'error' in case:
                    with self.assertRaises(OISError) as result:
                        self.check_case(case)
                    self.assertEqual(result.exception.diagnostic['code'], case['error'])
                else:
                    self.check_case(case)

    def check_case(self, case):
        root_format = case['root']
        if case['operation'] == 'resolve':
            files = source('leaf', ois_version=case['child'])
            if 'childLock' in case:
                lock = {'ois_version': case['childLock'], 'root': identity(metadata(files)), 'packages': []}
                files['idea.lock.yaml'] = json.dumps(lock).encode()
            child = trusted(files)
            root = source('root', ['leaf'], ois_version=root_format)
            result, found, _ = resolve(root, lambda _: child)
            child_meta, child_bytes = next(iter(found.values()))
            self.assertEqual(child_meta['ois_version'], case['child'])
            self.assertEqual(child_bytes, child.bytes)
            self.assertEqual(lock_for(result, found)['ois_version'], root_format)
        elif case['operation'] == 'lock':
            root = source('root', ois_version=root_format)
            lock = {'ois_version': case['marker'], 'root': identity(metadata(root)), 'packages': []}
            root['idea.lock.yaml'] = json.dumps(lock).encode()
            self.assertEqual(resolve(root)[0]['ois_version'], root_format)
        else:
            self.assertEqual(case['operation'], 'bundle')
            root, _, _, _ = build_release(source('root', ois_version=root_format), None, Budget())
            bundle, _ = bundle_from_release(root, digest(root))
            files = read_zip(bundle)
            manifest = json.loads(files['bundle.yaml'])
            self.assertEqual(manifest['ois_version'], root_format)
            manifest['ois_version'] = case['marker']
            files['bundle.yaml'] = json.dumps(manifest).encode()
            self.assertEqual(verify_bundle(zip_bytes(files))['manifest']['ois_version'], root_format)

    def test_format_checks_also_apply_to_a_previously_resolved_dependency(self):
        child = trusted(source('a-child', ois_version='1.0.0'))
        branch = trusted(source('z-branch', ['a-child']))
        packages = {'https://example.org/a-child': child, 'https://example.org/z-branch': branch}
        root = source('root', ['a-child', 'z-branch'], ois_version='1.0.0')
        with self.assertRaisesRegex(OISError, '^FORMAT_VERSION_CONFLICT:'):
            resolve(root, lambda key: packages[key[0]])

    def test_migration_regenerates_only_the_new_release_lock(self):
        leaf = trusted(source('leaf'))
        fetch = lambda key: leaf if key == ('https://example.org/leaf', '1.0.0') else None
        legacy, _, _, _ = build_release(source('root', ['leaf']), fetch, Budget())
        legacy_digest = digest(legacy)
        files = read_zip(legacy)
        front, body = files['IDEA.md'].split(b'\n---\n', 1)
        meta = json.loads(front.removeprefix(b'---\n'))
        meta.update(ois_version='1.0.0', version='1.1.0')
        files['IDEA.md'] = b'---\n' + json.dumps(meta).encode() + b'\n---\n' + body
        with self.assertRaisesRegex(OISError, '^LOCK_MISMATCH:'):
            build_release(files, fetch, Budget())
        del files['idea.lock.yaml']
        current, _, _, _ = build_release(files, fetch, Budget())
        self.assertEqual(verify_release(legacy, legacy_digest, fetch)[0]['version'], '1.0.0')
        self.assertEqual(verify_release(current, digest(current), fetch)[0]['version'], '1.1.0')
        packed, _ = bundle_from_release(current, digest(current), fetch)
        enclosed = read_zip(packed)
        self.assertEqual(enclosed['packages/root.zip'], current)
        self.assertEqual(enclosed[f'packages/{leaf.sha256}.zip'], leaf.bytes)
        self.assertEqual(json.loads(read_zip(current)['idea.lock.yaml'])['ois_version'], '1.0.0')
        self.assertEqual(json.loads(read_zip(legacy)['idea.lock.yaml'])['ois_version'], '0.1.0')
