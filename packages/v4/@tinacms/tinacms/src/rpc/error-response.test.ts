import { describe, expect, it } from 'vitest';
import { ContentError, ProviderRefusalError } from '../core/content/contract';
import { toErrorResponse } from './error-response';

const HOOK_REJECTED: unique symbol = Symbol.for('tinacms.error.hook-rejected');
const CONTENT_WRITE: unique symbol = Symbol.for('tinacms.error.content-write');
const INVALID_SAVE_INPUT: unique symbol = Symbol.for(
  'tinacms.error.invalid-save-input'
);
const UNPLACED_VALIDATION: unique symbol = Symbol.for(
  'tinacms.error.unplaced-validation'
);
const BODY_TOO_LARGE: unique symbol = Symbol.for(
  'tinacms.error.body-too-large'
);

// Error classes of a second copy of the package: same brands, other classes.
class SecondCopyHookRejectedError extends Error {
  readonly [HOOK_REJECTED] = true;
}
class SecondCopyContentWriteError extends Error {
  readonly [CONTENT_WRITE] = true;
}
class SecondCopyUnplacedValidationError extends Error {
  readonly [UNPLACED_VALIDATION] = true;
}
class SecondCopyInvalidSaveInputError extends Error {
  readonly [INVALID_SAVE_INPUT] = true;
}
class SecondCopyRequestBodyTooLargeError extends Error {
  readonly [BODY_TOO_LARGE] = true;
}

describe('toErrorResponse', () => {
  it.each([
    [new SecondCopyHookRejectedError('No'), 422, 'hook-rejected'],
    [new SecondCopyContentWriteError('Repair it'), 400, 'write-refused'],
    [
      new SecondCopyUnplacedValidationError('Too short.'),
      422,
      'unplaced-validation',
    ],
    [
      new ProviderRefusalError('untraceable-items', 'Spread the item.'),
      422,
      'untraceable-items',
    ],
    [new SecondCopyInvalidSaveInputError('Bad input'), 400, 'invalid-input'],
    [new SecondCopyRequestBodyTooLargeError('Too big'), 413, 'body-too-large'],
  ])('maps %s', async (cause, status, code) => {
    const response = toErrorResponse(cause, 'test');
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({
      error: { code, message: cause.message },
    });
  });
});

describe('toErrorResponse of a conflict', () => {
  class SecondCopyContentError extends Error {
    readonly code = 'conflict';
    constructor(message: string) {
      super(message);
      this.name = 'ContentError';
    }
  }

  it.each([
    ['a ContentError', new ContentError('conflict', 'db row 7 changed')],
    [
      'a ProviderRefusalError',
      new ProviderRefusalError('conflict', 'db row 7 changed'),
    ],
    ['a ContentError of a second copy', new SecondCopyContentError('row 7')],
  ])('answers 409 with the fixed message for %s', async (_name, cause) => {
    const response = toErrorResponse(cause, 'test');
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: 'conflict',
        message: 'Someone else saved this document first.',
      },
    });
  });

  it('keeps the response of another ContentError code', async () => {
    const response = toErrorResponse(new ContentError('forbidden'), 'test');
    expect(response.status).toBe(500);
  });
});
