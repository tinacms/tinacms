import { ContentError } from '../core/content/contract';
import {
  RichTextSerializeError,
  UnwritableListError,
} from '../plugins/fields/rich-text/rich-text-codec';
import { AfterSaveHookError, FormValidationError } from '../editor/hooks';

export interface SaveFailureWords {
  title: string;
  text: string;
  /** A local disk failure offers Retry and Dismiss, and has no close button. */
  disk: boolean;
  /** The toast's main action. A failure that a retry cannot fix has none. */
  action?: string;
  /** False when saving again cannot succeed until the editor changes something. */
  retry: boolean;
}

const TRY_AGAIN = 'Your edits are kept. Try again in a few seconds.';

const failure = (
  reason: string,
  text = TRY_AGAIN,
  disk = false,
  action = 'Retry'
) => ({
  title: `Couldn't save. ${reason}`,
  text,
  disk,
  action,
  retry: true,
});

// The words the editor reads, from a fixed set keyed by the reason. Text the
// server or a provider wrote never reaches the screen; the caller logs it. The
// exceptions are written for the editor: a hook's `reject(message)` (ADR-028 §5),
// and a validator's message that no field can show.
export function saveFailureWords(
  cause: unknown,
  defaultBranch?: string
): SaveFailureWords {
  if (cause instanceof FormValidationError) {
    return failure(
      'Some fields are not valid.',
      'Fix the marked fields, then try again.'
    );
  }
  if (cause instanceof AfterSaveHookError) {
    return {
      title: 'The document was saved. An afterSave hook failed.',
      text: 'Check the browser console for the reason.',
      disk: false,
      action: 'Retry',
      retry: true,
    };
  }
  if (
    cause instanceof RichTextSerializeError &&
    cause.cause instanceof UnwritableListError
  ) {
    return {
      ...failure(
        `${cause.cause.field} in ${cause.cause.embed} can't be saved.`,
        "That list can't be written in an embed. Remove the embed, then save again. Your edits are kept.",
        false,
        'Dismiss'
      ),
      retry: false,
    };
  }
  if (cause instanceof RichTextSerializeError) {
    return {
      ...failure(
        "A rich-text field holds content its file can't store.",
        'For example, a list of blocks inside an embed. Remove it, then save again. Your edits are kept.',
        false,
        'Dismiss'
      ),
      retry: false,
    };
  }
  if (cause instanceof ContentError) {
    switch (cause.code) {
      case 'write-refused':
        return failure(
          "The file couldn't be written to disk.",
          TRY_AGAIN,
          true
        );
      case 'branch-not-found':
        return failure(
          'This branch no longer exists.',
          `Your edits are kept. Save them to a new branch made from ${defaultBranch ?? 'the default branch'}.`,
          false,
          'Save to new branch'
        );
      case 'not-indexed':
        return failure("This branch isn't ready yet.");
      case 'unauthorized':
        return failure('Your session has ended.');
      case 'forbidden':
        return failure("You don't have permission to save.");
      case 'network':
        return failure("Can't reach the content server.");
      case 'validation':
        return failure(
          'Some fields are not valid.',
          'Fix the marked fields, then try again.'
        );
      case 'name-taken':
        return failure(
          'A document or folder with that name already exists.',
          'Your copy is kept. Discard it, then duplicate again with another name.'
        );
      case 'hook-rejected':
        return {
          title: `Couldn't save. ${cause.message}`,
          text: 'Your edits are kept.',
          disk: false,
          retry: false,
        };
      case 'unplaced-validation':
        return {
          title: `Couldn't save. ${cause.message}`,
          text: 'A save hook changed this value, so no field can show the error. Your edits are kept.',
          disk: false,
          retry: false,
        };
      case 'untraceable-items':
        return {
          title: `Couldn't save. ${cause.message}`,
          text: 'Nothing was saved. Your edits are kept.',
          disk: false,
          retry: false,
        };
      case 'conflict':
        return failure('Someone else saved this document first.');
      default:
        break;
    }
  }
  return failure('Something went wrong.');
}
