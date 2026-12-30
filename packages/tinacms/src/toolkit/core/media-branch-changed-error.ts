export class MediaBranchChangedError extends Error {
  constructor() {
    super(
      'The branch changed before the upload started, so nothing was uploaded.'
    );
  }
}
