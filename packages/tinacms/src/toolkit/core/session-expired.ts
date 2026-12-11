import { isErrorNamed } from './errors';
import type { EventBus } from './event';

export class SessionExpiredError extends Error {
  constructor() {
    super('Your session has ended. Please sign in again.');
    this.name = 'SessionExpiredError';
  }
}

export const isSessionExpiredError = (
  error: unknown
): error is SessionExpiredError =>
  error instanceof SessionExpiredError ||
  isErrorNamed(error, 'SessionExpiredError');

/**
 * Thrown by an auth provider when it got no answer about the session, so the
 * auth wall offers Retry without signing the editor out.
 */
export class SessionCheckUnavailableError extends Error {
  constructor(
    message = 'The session could not be checked. Please try again.',
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'SessionCheckUnavailableError';
  }
}

export const isSessionCheckUnavailableError = (
  error: unknown
): error is SessionCheckUnavailableError =>
  error instanceof SessionCheckUnavailableError ||
  isErrorNamed(error, 'SessionCheckUnavailableError');

// The auth wall subscribes and returns the user to the login modal.
export const dispatchSessionExpired = (events: EventBus) => {
  events.dispatch({ type: 'cms:session-expired' });
};
