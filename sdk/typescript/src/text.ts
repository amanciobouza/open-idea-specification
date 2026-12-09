import { isMap, isScalar, isSeq, parseDocument, type Node } from 'yaml';
import { check, OISError } from './errors.js';

export const MAX_IDEA_BYTES = 4 * 1024 * 1024;
export const MAX_YAML_BYTES = 1_000_000;
export const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

export function decode(bytes: Uint8Array, path: string, code = 'INVALID_METADATA'): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (cause) {
    throw new OISError([{ code, path, message: 'Expected valid UTF-8' }], { cause });
  }
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const jsonNumber = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/;

export function parseYaml(text: string, path: string): Json {
  check(encode(text).length <= MAX_YAML_BYTES, 'SIZE_LIMIT', path, 'YAML exceeds the byte limit');
  const valid = (condition: unknown, message: string) => check(condition, 'INVALID_YAML', path, message);
  try {
    valid(!/^%/m.test(text), 'YAML directives are not supported');
    const doc = parseDocument(text, {
      version: '1.2', schema: 'failsafe', uniqueKeys: false, merge: false, prettyErrors: false,
    });
    valid(!doc.errors.length && !doc.warnings.length, 'Expected a single, valid YAML document');

    // Never use YAML's object conversion (which can resolve aliases or custom types).
    let nodes = 0;
    function convert(node: Node | null, depth: number): Json {
      check(depth <= 41 && ++nodes <= 100_000, 'SIZE_LIMIT', path, 'YAML tree exceeds limits');
      if (node === null) return '';
      valid(!node.tag && !('anchor' in node && node.anchor), 'Tags, anchors and aliases are forbidden');
      if (isScalar(node)) {
        const value = String(node.value ?? '');
        valid(!/\p{Surrogate}/u.test(value), 'Expected Unicode scalar values');
        if (node.type === 'PLAIN') {
          if (value === 'null') return null;
          if (value === 'true' || value === 'false') return value === 'true';
          if (jsonNumber.test(value)) {
            const n = Number(value);
            valid(Number.isFinite(n), 'Non-finite number');
            return n;
          }
        }
        return value;
      }
      check(depth <= 40, 'SIZE_LIMIT', path, 'YAML nesting exceeds limit');
      if (isSeq(node)) {
        check(node.items.length <= 8192, 'SIZE_LIMIT', path, 'YAML sequence exceeds limit');
        return node.items.map(item => convert(item as Node | null, depth + 1));
      }
      if (isMap(node)) {
        const out: Record<string, Json> = Object.create(null);
        for (const { key, value } of node.items) {
          valid(isScalar(key), 'Expected a string mapping key');
          const name = convert(key as Node, depth + 1);
          check(typeof name === 'string' && name !== '<<' && !Object.hasOwn(out, name),
            'INVALID_YAML', path, 'Duplicate or invalid mapping key');
          out[name] = convert(value as Node | null, depth + 1);
        }
        return out;
      }
      throw new OISError([{ code: 'INVALID_YAML', path, message: 'Aliases are forbidden' }]);
    }
    return convert(doc.contents, 1);
  } catch (cause) {
    if (cause instanceof OISError) throw cause;
    throw new OISError([{ code: cause instanceof RangeError ? 'SIZE_LIMIT' : 'INVALID_YAML',
      path, message: 'Could not parse YAML within limits' }], { cause });
  }
}
