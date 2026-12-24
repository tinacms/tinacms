/** The file may have reached storage, but nothing confirmed it either way. */
export class MediaUploadUnconfirmedError extends Error {
  readonly isUploadUnconfirmed = true;

  constructor(filename: string, cause: unknown) {
    let reason = String(cause);
    if (cause instanceof Error) reason = cause.message;
    super(
      `${reason.replace(/\.$/, '')}. "${filename}" may still have been saved.`
    );
  }
}

// by property so the check survives duplicate module copies in a bundle
const isMarked = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  return 'isUploadUnconfirmed' in error && error.isUploadUnconfirmed === true;
};

/** Also true for an error that wraps a marked one as its `cause`. */
export const isUploadUnconfirmed = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  return isMarked(error) || isMarked(error.cause);
};
