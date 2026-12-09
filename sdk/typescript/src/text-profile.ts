import folding from '../../../ois/data/unicode-casefold-17.0.0.json';
import language from '../../../ois/data/language-v1.json';

const mappings: Readonly<Record<number, string>> = folding.mappings;
const grandfathered = new Set(language.grandfathered);
const fullMatch = (pattern: string) => new RegExp(`^(?:${pattern})(?![\\s\\S])`);
const langtag = fullMatch(language.langtag_pattern);
const privateUse = fullMatch(language.private_use_pattern);
export const MAX_LANGUAGE_LENGTH = language.max_length;

/** Unicode 17.0.0 full default folding; not normalization or filename rewriting. */
export function foldPathSegment(segment: string): string {
  let folded = '';
  for (const scalar of segment) folded += mappings[scalar.codePointAt(0)!] ?? scalar;
  return folded;
}

/** RFC 5646 well-formedness only, independent of ICU and IANA snapshots. */
export function v1LanguageSyntax(tag: string): boolean {
  if (!tag || tag.length > MAX_LANGUAGE_LENGTH || /[^A-Za-z0-9-]/.test(tag)) return false;
  const lower = tag.toLowerCase();
  if (grandfathered.has(lower) || privateUse.test(lower)) return true;
  const match = langtag.exec(lower);
  if (!match) return false;
  const variants = match[1].split('-').slice(1);
  const extensions = match[2].split('-').filter(subtag => subtag.length === 1);
  return new Set(variants).size === variants.length && new Set(extensions).size === extensions.length;
}
