import { check } from './errors.js';

/** The default wire format remains the published 0.1 profile. */
export const OIS_VERSION = '0.1.0' as const;
/** Explicit opt-in to the experimental 1.0 wire format. */
export const OIS_VERSION_1_0 = '1.0.0' as const;
export type OisVersion = typeof OIS_VERSION | typeof OIS_VERSION_1_0;

export function isOisVersion(value: unknown): value is OisVersion {
  return value === OIS_VERSION || value === OIS_VERSION_1_0;
}

export function checkFormat(value: unknown, path: string): void {
  if (value && typeof value === 'object' && 'ois_version' in value && Object.hasOwn(value, 'ois_version')) {
    check(isOisVersion(value.ois_version), 'UNSUPPORTED_OIS_VERSION', path, 'Unsupported OIS format version');
  }
}

export function checkChildFormat(parent: OisVersion, child: OisVersion, path: string): void {
  check(parent !== OIS_VERSION || child === OIS_VERSION, 'FORMAT_VERSION_CONFLICT', path,
    'A 0.1 release cannot depend on a newer format');
}
