import { readFile, rm, mkdir, writeFile, copyFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import Ajv2020 from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import standalone from 'ajv/dist/standalone/index.js';
import { build } from 'esbuild';

const root = new URL('../../../', import.meta.url);
const ajv = new Ajv2020({ code: { source: true, esm: true }, ownProperties: true });
formats(ajv, ['uri', 'date']);
const generated = new URL('../.generated/', import.meta.url);
await rm('dist', { recursive: true, force: true });
await mkdir(generated, { recursive: true });
for (const [name, file] of [
  ['metadata', 'ois/idea.schema.json'],
  ['idea-v1', 'ois/schemas/v1.0/idea.schema.json'],
  ['lockfile-v1', 'ois/schemas/v1.0/lockfile.schema.json'],
  ['bundle-v1', 'ois/schemas/v1.0/bundle.schema.json'],
]) {
  const schema = JSON.parse(await readFile(new URL(file, root), 'utf8'));
  await writeFile(new URL(`${name}.mjs`, generated), standalone(ajv, ajv.compile(schema)));
}
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc'], { stdio: 'inherit' });
const { metafile } = await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  // Ajv's general-purpose helper invokes valueOf/toString, which is not appropriate
  // for null-prototype JSON/YAML maps or for untrusted keys with those names.
  alias: { 'ajv/dist/runtime/equal': './src/json-equal.ts' },
  outfile: 'dist/index.js',
  metafile: true,
});
await copyFile(new URL('LICENSES/Apache-2.0.txt', root), 'dist/LICENSE');
const bundled = new Set(Object.keys(metafile.inputs)
  .map(path => /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1]).filter(Boolean));
const notices = [];
const unicodeLicense = await readFile(new URL('ois/data/unicode-license-v3.txt', root), 'utf8');
notices.push(`=== Unicode Character Database 17.0.0 — CaseFolding.txt ===\n${unicodeLicense.trim()}`);
for (const name of [...bundled].sort()) {
  const dir = `node_modules/${name}`;
  const files = (await readdir(dir)).filter(file => /^(licen[cs]e|notice|copying)(\.|$)/i.test(file));
  if (!files.length) throw new Error(`Missing third-party license for ${name}`);
  for (const file of files.sort()) {
    notices.push(`=== ${name}: ${file} ===\n${(await readFile(`${dir}/${file}`, 'utf8')).trim()}`);
  }
}
await writeFile('dist/THIRD-PARTY-NOTICES.txt', notices.join('\n\n') + '\n');
