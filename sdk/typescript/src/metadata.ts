import { parse as parseLanguage } from 'bcp-47';
import validateLegacy from '../.generated/metadata.mjs';
import validateV1 from '../.generated/idea-v1.mjs';
import { check, licenseWarning, OISError, type Diagnostic } from './errors.js';
import { checkFormat, OIS_VERSION_1_0, type OisVersion } from './format.js';
import { decode, encode, MAX_IDEA_BYTES, MAX_YAML_BYTES, parseYaml } from './text.js';
import { MAX_LANGUAGE_LENGTH, v1LanguageSyntax } from './text-profile.js';
import { checkFiles, safePath, type Files } from './zip.js';

export interface Identity { id: string; version: string }
export interface Dependency extends Identity { alias: string }
export interface Actor { id: string; name: string; type: 'human' | 'agent' | 'organization' }
export interface Binding { requirement: string; dependency: string; capability: string }
export interface Metadata extends Identity {
  ois_version: OisVersion;
  name: string;
  description: string;
  license: 'CC0-1.0' | 'CC-BY-4.0' | 'CC-BY-SA-4.0';
  type?: string;
  authors?: Actor[];
  contributors?: Actor[];
  tags?: string[];
  language?: string;
  status?: 'concept' | 'draft' | 'specified' | 'implemented' | 'validated';
  created?: string;
  repository?: string;
  homepage?: string;
  derived_from?: Identity & { relationship: 'fork'; sha256?: string };
  assets?: string[];
  specifications?: string[];
  dependencies?: Dependency[];
  provides?: string[];
  requires?: string[];
  bindings?: Binding[];
  extensions?: Record<string, unknown>;
}

export interface IdeaDocument { metadata: Metadata; body: string }
export type ValidationResult =
  | { valid: true; metadata: Metadata; errors: []; warnings: Diagnostic[] }
  | { valid: false; errors: readonly Diagnostic[]; warnings: [] };

export function parseIdea(bytes: Uint8Array): IdeaDocument {
  check(bytes.length <= MAX_IDEA_BYTES, 'SIZE_LIMIT', 'IDEA.md', 'Markdown exceeds the byte limit');
  const text = decode(bytes, 'IDEA.md');
  const start = /^---\r?\n/.exec(text);
  check(start, 'INVALID_METADATA', 'IDEA.md', 'Expected opening front matter delimiter');
  const rest = text.slice(start[0].length);
  const end = /(?:^|\n)---(?:\r?\n|$)/.exec(rest);
  check(end, 'INVALID_METADATA', 'IDEA.md', 'Expected closing front matter delimiter');
  const body = rest.slice(end.index + end[0].length);
  check(body.trim(), 'INVALID_METADATA', 'IDEA.md', 'Empty Markdown body');
  const value = parseYaml(rest.slice(0, end.index + (end[0][0] === '\n' ? 1 : 0)), 'IDEA.md');
  checkFormat(value, '/ois_version');
  let validateSchema = validateLegacy;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (value.ois_version === OIS_VERSION_1_0) validateSchema = validateV1;
    check(typeof value.language !== 'string' || value.language.length <= MAX_LANGUAGE_LENGTH,
      'SIZE_LIMIT', '/language', 'Language tag exceeds limit');
    // The schema's deep uniqueItems checks are quadratic for object arrays.
    for (const field of ['authors', 'contributors', 'dependencies', 'bindings']) {
      const fieldValue = value[field];
      check(!Array.isArray(fieldValue) || fieldValue.length <= 512,
        'SIZE_LIMIT', `/${field}`, 'Metadata array exceeds limit');
    }
  }
  if (!validateSchema(value)) {
    throw new OISError((validateSchema.errors ?? []).map(error => {
      const field = error.params.missingProperty ?? error.params.additionalProperty;
      const path = typeof field === 'string'
        ? error.instancePath + '/' + field.replaceAll('~', '~0').replaceAll('/', '~1')
        : error.instancePath;
      return {
        code: 'INVALID_METADATA',
        path,
        message: error.message ?? error.keyword,
      };
    }));
  }
  const metadata = value as unknown as Metadata;
  // The schema checks RFC 3986 URI syntax; HTTPS additionally needs a nonempty host.
  const uris: [string, string | undefined][] = [
    ['/id', metadata.id], ['/homepage', metadata.homepage], ['/repository', metadata.repository],
    ['/derived_from/id', metadata.derived_from?.id],
    ...['authors', 'contributors', 'dependencies'].flatMap(field =>
      (metadata[field as 'authors' | 'contributors' | 'dependencies'] ?? [])
        .map((entry, i): [string, string] => [`/${field}/${i}/id`, entry.id])),
  ];
  for (const [path, uri] of uris) {
    if (uri !== undefined) {
      const authority = uri.slice(8).split('/')[0];
      const hostAndPort = authority.slice(authority.lastIndexOf('@') + 1);
      check(hostAndPort && !hostAndPort.startsWith(':'), 'INVALID_METADATA', path, 'HTTPS URI must have a host');
    }
  }
  if (metadata.language !== undefined) {
    if (metadata.ois_version === OIS_VERSION_1_0) {
      check(v1LanguageSyntax(metadata.language), 'INVALID_METADATA', '/language', 'Invalid BCP 47 language tag');
    } else {
      let issue: string | undefined;
      const tag = parseLanguage(metadata.language, { onmessage: ({ reason }) => { issue ??= reason; } });
      check(tag && !issue, 'INVALID_METADATA', '/language', issue ?? 'Invalid BCP 47 language tag');
    }
  }
  check(metadata.derived_from?.id !== metadata.id, 'INVALID_METADATA', '/derived_from/id',
    'A fork must have a different identity from its parent');
  const aliases = new Set<string>();
  for (const [index, edge] of (metadata.dependencies ?? []).entries()) {
    check(!aliases.has(edge.alias), 'INVALID_METADATA', `/dependencies/${index}/alias`, 'Duplicate dependency alias');
    aliases.add(edge.alias);
  }
  for (const path of [...(metadata.assets ?? []), ...(metadata.specifications ?? [])]) safePath(path);
  for (const [index, binding] of (metadata.bindings ?? []).entries()) {
    check(metadata.requires?.includes(binding.requirement) && aliases.has(binding.dependency),
      'CONTRACT_MISMATCH', `/bindings/${index}`, 'Binding must name a declared requirement and direct dependency alias');
  }
  return { metadata, body };
}

export function readPackage(files: Files): IdeaDocument {
  checkFiles(files);
  const idea = files.get('IDEA.md');
  check(idea, 'MISSING_FILE', 'IDEA.md', 'Missing IDEA.md');
  const parsed = parseIdea(idea);
  for (const path of [...(parsed.metadata.assets ?? []), ...(parsed.metadata.specifications ?? [])]) {
    check(files.has(path), 'MISSING_FILE', path, 'Missing referenced file');
  }
  return parsed;
}

export function validate(input: Uint8Array | Files): ValidationResult {
  try {
    const { metadata } = input instanceof Uint8Array ? parseIdea(input) : readPackage(input);
    const warnings = [licenseWarning, ...metadataWarnings(metadata, '/language')];
    return { valid: true, metadata, errors: [], warnings };
  } catch (error) {
    if (!(error instanceof OISError)) throw error;
    return { valid: false, errors: error.errors, warnings: [] };
  }
}

export function metadataWarnings(m: Metadata, path: string): Diagnostic[] {
  return m.language === undefined ? [] : [{
    code: 'LANGUAGE_REVIEW_REQUIRED', path, message: 'BCP 47 syntax was checked, not registry membership of subtags.',
  }];
}

export function yamlBytes(value: unknown, path: string): Uint8Array<ArrayBuffer> {
  // These internal documents contain only bounded-depth JSON-compatible data.
  // Enforce the byte budget incrementally, before joining the complete document.
  const parts: string[] = [];
  let size = 0;
  function append(part: string) {
    size += encode(part).length;
    check(size <= MAX_YAML_BYTES, 'SIZE_LIMIT', path, 'Generated YAML exceeds the byte limit');
    parts.push(part);
  }
  function write(item: unknown) {
    if (Array.isArray(item)) {
      append('[');
      item.forEach((child, index) => { if (index) append(','); write(child); });
      append(']');
    } else if (item && typeof item === 'object') {
      append('{');
      Object.entries(item).forEach(([key, child], index) => {
        if (index) append(',');
        append(JSON.stringify(key));
        append(':');
        write(child);
      });
      append('}');
    } else {
      append(JSON.stringify(item));
    }
  }
  write(value);
  append('\n');
  return encode(parts.join(''));
}
