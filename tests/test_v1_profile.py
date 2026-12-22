"""Validate the 1.0 structures and template alongside the legacy profile."""
import copy
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

from ois.archive import read_zip, zip_bytes
from ois.core import FORMATS, validate
from ois.errors import OISError
from tests.test_distribution import source

ROOT = Path(__file__).resolve().parents[1]


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8'))


class V1ProfileTests(unittest.TestCase):
    def test_new_idea_template_uses_v1(self):
        result = validate((ROOT / 'IDEA.template.md').read_bytes())
        self.assertTrue(result['valid'], result)
        self.assertEqual(result['metadata']['ois_version'], '1.0.0')

    def test_shared_schema_cases(self):
        fixtures = read_json('tests/fixtures/v1-profile-schemas.json')
        validators = {}
        for name in fixtures['documents']:
            schema = read_json(f'ois/schemas/v1.0/{name}.schema.json')
            Draft202012Validator.check_schema(schema)
            validators[name] = Draft202012Validator(schema, format_checker=FORMATS)

        for case in fixtures['cases']:
            with self.subTest(case=case['name']):
                schema = case['schema']
                document = copy.deepcopy(fixtures['documents'][schema])
                if 'path' in case:
                    parent = document
                    for part in case['path'][:-1]:
                        parent = parent[part]
                    key = case['path'][-1]
                    if case.get('remove'):
                        del parent[key]
                    else:
                        parent[key] = case['value']
                self.assertEqual(validators[schema].is_valid(document), case['valid'])

    def test_shared_zip_path_cases(self):
        for case in read_json('tests/fixtures/v1-profile-paths.json'):
            with self.subTest(case=case['name']):
                files = {path: path.encode('utf-8') for path in case['paths']}
                if 'error' in case:
                    with self.assertRaises(OISError) as result:
                        zip_bytes(files)
                    self.assertEqual(result.exception.diagnostic['code'], case['error'])
                else:
                    self.assertEqual(read_zip(zip_bytes(files)), files)

    def test_shared_language_cases(self):
        for case in read_json('tests/fixtures/v1-language-cases.json'):
            with self.subTest(case=case['name']):
                tag = case['tag']
                if 'length' in case:
                    remaining = case['length'] - len(tag)
                    full, final = divmod(remaining + 1, 9)
                    tag += '-'.join(['a' * 8] * full + (['a' * (final - 1)] if final else []))
                    self.assertEqual(len(tag), case['length'])
                self.check_language(tag, '1.0.0', case.get('error'))
                if 'legacyError' in case:
                    self.check_language(tag, '0.1.0', case['legacyError'])

    def check_language(self, tag, version, error):
        files = source('language', ois_version=version)
        lines = files['IDEA.md'].decode().splitlines()
        meta = json.loads(lines[1])
        meta['language'] = tag
        lines[1] = json.dumps(meta)
        files['IDEA.md'] = '\n'.join(lines).encode()
        report = validate(files)
        if error:
            self.assertFalse(report['valid'])
            self.assertEqual(report['errors'][0]['code'], error)
        else:
            self.assertTrue(report['valid'], report)
            self.assertEqual(report['metadata']['language'], tag)
            self.assertIn('LANGUAGE_REVIEW_REQUIRED', {warning['code'] for warning in report['warnings']})
