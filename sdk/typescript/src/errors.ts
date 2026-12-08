export interface Diagnostic {
  code: string;
  path: string;
  message: string;
}

export class OISError extends Error {
  constructor(readonly errors: readonly Diagnostic[], options?: ErrorOptions) {
    super(errors.map(({ code, path, message }) => `${code} ${path}: ${message}`).join('; '), options);
    this.name = 'OISError';
  }
}

export function check(condition: unknown, code: string, path: string, message: string): asserts condition {
  if (!condition) throw new OISError([{ code, path, message }]);
}

export const licenseWarning: Readonly<Diagnostic> = Object.freeze({
  code: 'LICENSE_REVIEW_REQUIRED', path: '',
  message: 'Review rights, notices and attribution before redistribution; validation is not license clearance.',
});
