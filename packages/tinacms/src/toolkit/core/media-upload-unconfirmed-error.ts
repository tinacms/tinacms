/** The file may have reached storage, but nothing confirmed it either way. */
export class MediaUploadUnconfirmedError extends Error {
  constructor(filename: string, cause: unknown) {
    let reason = String(cause);
    if (cause instanceof Error) reason = cause.message;
    super(
      `${reason.replace(/\.$/, '')}. "${filename}" may still have been saved.`
    );
  }
}
