/** Kódy chyb souboru projektu; UI je převádí na i18n klíče `io.error.<code>`. */
export type EdcErrorCode =
  | 'not-zip'
  | 'missing-manifest'
  | 'invalid-manifest'
  | 'missing-project'
  | 'invalid-json'
  | 'unsupported-version'
  | 'invalid-project';

export class EdcError extends Error {
  override readonly name = 'EdcError';
  constructor(
    readonly code: EdcErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}
