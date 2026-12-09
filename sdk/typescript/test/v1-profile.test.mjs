import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { readArchive, writeArchive } from '../dist/index.js';
import { code, encode, fixture, repo } from './helpers.mjs';

const { documents, cases } = fixture('v1-profile-schemas.json');
const ajv = new Ajv2020({ ownProperties: true });
formats(ajv, ['uri', 'date']);
const validators = new Map(Object.keys(documents).map(name => [
  name,
  ajv.compile(JSON.parse(readFileSync(new URL(`ois/schemas/v1.0/${name}.schema.json`, repo), 'utf8'))),
]));

for (const spec of cases) {
  test(`v1 draft schema: ${spec.name}`, () => {
    const document = structuredClone(documents[spec.schema]);
    if (spec.path) {
      const parent = spec.path.slice(0, -1).reduce((value, key) => value[key], document);
      const field = spec.path.at(-1);
      if (spec.remove) delete parent[field];
      else parent[field] = spec.value;
    }
    const validate = validators.get(spec.schema);
    assert.equal(validate(document), spec.valid, JSON.stringify(validate.errors));
  });
}

for (const spec of fixture('v1-profile-paths.json')) {
  test(`v1 draft ZIP path: ${spec.name}`, () => {
    const files = new Map(spec.paths.map(path => [path, encode(path)]));
    if (spec.error) assert.throws(() => writeArchive(files), code(spec.error));
    else assert.deepEqual(readArchive(writeArchive(files)), files);
  });
}
