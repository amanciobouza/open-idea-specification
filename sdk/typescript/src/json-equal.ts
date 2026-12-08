/** JSON equality: compare own data only; object ordering is insignificant. */
export default function equal(expected: unknown, actual: unknown): boolean {
  if (expected === actual) return true;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.length === actual.length && expected.every((x, i) => equal(x, actual[i]));
  }
  if (!expected || typeof expected !== 'object' || !actual || typeof actual !== 'object' || Array.isArray(actual)) {
    return false;
  }
  const entries = Object.entries(expected);
  return entries.length === Object.keys(actual).length && entries.every(([k, v]) =>
    Object.hasOwn(actual, k) && equal(v, (actual as Record<string, unknown>)[k]));
}
