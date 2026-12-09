import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ois.cli import main

BASE = Path(__file__).resolve().parents[1]


class CLITests(unittest.TestCase):
    def test_init_defaults_to_legacy_but_allows_explicit_v1(self):
        with tempfile.TemporaryDirectory() as folder:
            for name, options, expected in [
                ('legacy', (), '0.1.0'),
                ('draft-v1', ('--ois-version', '1.0.0'), '1.0.0'),
            ]:
                with self.subTest(name=name):
                    target = Path(folder) / name
                    status, result = self.run_cli('init', target, '--id', f'https://example.org/{name}', *options)
                    self.assertEqual(status, 0, result)
                    status, result = self.run_cli('validate', target)
                    self.assertEqual(status, 0, result)
                    self.assertEqual(result['metadata']['ois_version'], expected)

    def test_structured_error(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'IDEA.md'
            path.write_bytes(b'Missing front matter')
            status, result = self.run_cli('validate', path)
        self.assertEqual(status, 1)
        self.assertEqual(result['errors'][0]['code'], 'INVALID_METADATA')
        self.assertEqual(result['errors'][0]['path'], 'IDEA.md')

    def test_published_bundle_round_trip(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            cache = path / 'cache'
            archive, bundle = path / 'release.zip', path / 'bundle.zip'
            source = BASE / 'examples/address-book'
            status, built = self.run_cli('--cache', cache, 'release', source, '--output', archive)
            self.assertEqual(status, 0, built)
            expected = built['sha256']
            for args in [
                ('cache-add', archive, '--sha256', expected),
                ('verify-release', archive, '--sha256', expected),
                ('bundle', archive, '--sha256', expected, '--output', bundle),
            ]:
                status, result = self.run_cli('--cache', cache, *args)
                self.assertEqual(status, 0, result)
            status, verified = self.run_cli('verify-bundle', bundle, '--sha256', result['sha256'])
            self.assertEqual(status, 0, verified)
            self.assertEqual(verified['manifest']['root']['sha256'], expected)

    @staticmethod
    def run_cli(*args):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch('sys.argv', ['ois', *map(str, args)]), contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            status = main()
        return status, json.loads(stderr.getvalue() if status else stdout.getvalue())
