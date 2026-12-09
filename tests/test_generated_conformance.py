"""Bounded properties checked against the same corpus as the TypeScript SDK."""
import base64
import unittest
from collections import Counter

from ois.core import (
    Budget, OISError, TrustedRelease, build_release, bundle_from_release, digest,
    lock_for, parse_idea, read_zip, resolve, validate, verify_bundle, zip_bytes,
)
from tests.compat_corpus import corpus, markdown

CASES = corpus()


class GeneratedConformanceTests(unittest.TestCase):
    def test_generated_markdown(self):
        for case in CASES:
            with self.subTest(sample=case['label']):
                valid = case['markdown'].encode('utf-8')
                report = validate(valid)
                self.assertTrue(report['valid'], report)
                self.assertEqual(report['metadata']['name'], case['label'])
                self.assertEqual(parse_idea(valid)[1].rstrip('\r\n'), case['body'])
                invalid = validate(case['invalid'].encode('utf-8'))
                self.assertFalse(invalid['valid'])
                self.assertEqual(invalid['errors'][0]['code'], case['error'])
                mutated = bytearray(valid)
                mutated[case['markdown_offset']] ^= case['bit']
                report = validate(bytes(mutated))
                if report['valid']:
                    self.assertEqual(report['metadata'], parse_idea(bytes(mutated))[0])
                else:
                    self.assertTrue({'code', 'path', 'message'} <= report['errors'][0].keys())

    def test_generated_zip_round_trips(self):
        for case in CASES:
            with self.subTest(sample=case['label']):
                files = {name: base64.b64decode(value) for name, value in case['zip_files'].items()}
                archive = zip_bytes(files)
                self.assertEqual(read_zip(archive), files)
                with self.assertRaisesRegex(OISError, '^INVALID_ARCHIVE:'):
                    read_zip(archive[:-case['truncate']])
                mutated = bytearray(archive)
                mutated[case['zip_offset'] % len(mutated)] ^= case['bit']
                try:
                    contents = read_zip(bytes(mutated))
                except OISError as rejected:
                    self.assertTrue(rejected.diagnostic['code'])
                else:
                    self.assertEqual(contents, files)

    def test_generated_graphs_and_bundles(self):
        for case in CASES:
            with self.subTest(sample=case['label']):
                self.check_graph(case['graph'])

    def check_graph(self, graph):
        nodes, reachable, target = graph['nodes'], graph['reachable'], graph['target']
        files = [{'IDEA.md': markdown(meta).encode('utf-8')} for meta in nodes]
        cache = {}
        for meta, source in zip(reversed(nodes), reversed(files)):
            archive, _, _, _ = build_release(source, cache.get, Budget())
            cache[(meta['id'], meta['version'])] = TrustedRelease(archive, digest(archive))
        calls = Counter()

        def fetch(key):
            calls[key[0]] += 1
            return cache.get(key)

        root, found, _ = resolve(files[0], fetch)
        self.assertEqual(calls, Counter(dict.fromkeys(reachable, 1)))
        self.assertEqual(sorted(key[0] for key in found), reachable)
        lock = lock_for(root, found)
        self.assertEqual([item['id'] for item in lock['packages']], reachable)
        self.assertEqual(lock_for(*resolve(files[0], cache.get)[:2]), lock)

        original = cache[(root['id'], root['version'])]
        packed, _ = bundle_from_release(*original, cache.get)
        report = verify_bundle(packed, digest(packed))
        packed_files = read_zip(packed)
        self.assertEqual(packed_files['packages/root.zip'], original.bytes)
        self.assertEqual(report['dependencies'], len(reachable))
        for item in report['manifest']['packages']:
            self.assertEqual(packed_files[item['path']], cache[(item['id'], item['version'])].bytes)

        with self.assertRaisesRegex(OISError, '^DEPENDENCY_NOT_FOUND:'):
            resolve(files[0], lambda key: None if key[0] == target else cache.get(key))
        with self.assertRaisesRegex(OISError, '^HASH_MISMATCH:'):
            resolve(files[0], lambda key: cache[key]._replace(sha256='0' * 64) if key[0] == target else cache.get(key))
