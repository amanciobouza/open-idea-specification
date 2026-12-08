declare module '*.mjs' {
  const validate: {
    (data: unknown): boolean;
    errors: readonly {
      instancePath: string;
      keyword: string;
      message?: string;
      params: Record<string, unknown>;
    }[] | null;
  };
  export default validate;
}
