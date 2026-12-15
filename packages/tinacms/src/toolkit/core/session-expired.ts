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

// a subclass keeps its own name, so the name check lists each one
const SESSION_CHECK_UNAVAILABLE_NAMES = [
  'SessionCheckUnavailableError',
  'FetchFailedError',
  'TokenRefreshUnavailableError',
];

export const isSessionCheckUnavailableError = (
  error: unknown
): error is SessionCheckUnavailableError =>
  error instanceof SessionCheckUnavailableError ||
  SESSION_CHECK_UNAVAILABLE_NAMES.some((name) => isErrorNamed(error, name));

// The auth wall subscribes and returns the user to the login modal.
export const dispatchSessionExpired = (events: EventBus) => {
  events.dispatch({ type: 'cms:session-expired' });
};
