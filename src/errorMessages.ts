import {
  ICloudError,
  ICloudRequestError,
  isAuthError,
  isTransientError,
  RequestTimeoutError,
  UnsuccessfulRequestError,
} from './iCloudClient';
import { ICLOUD_UNREACHABLE_COPY } from './pages/Background/constants';

const GENERIC_ERROR_COPY = 'Something went wrong. Please try again.';
const TIMEOUT_ERROR_COPY = 'iCloud took too long to respond. Please try again.';
const SESSION_EXPIRED_ERROR_COPY =
  'Your iCloud session has expired. Please sign in again.';
const RATE_LIMITED_ERROR_COPY =
  'Too many requests. Please wait a moment and try again.';

const MAX_SERVER_MESSAGE_LENGTH = 200;

// Messages from iCloud are shown as they are, unless they look like they
// carry addresses or account identifiers.
const isDisplayableMessage = (message: string): boolean =>
  message.trim() !== '' &&
  message.length <= MAX_SERVER_MESSAGE_LENGTH &&
  !/[a-z][a-z0-9+.-]*:\/\/|www\.|\d{6,}|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(
    message
  );

/**
 * Turns an error into short text that can be shown to the user. Request
 * details, such as addresses and account identifiers, are never included.
 */
export const toUserMessage = (e: unknown): string => {
  if (isAuthError(e)) {
    return SESSION_EXPIRED_ERROR_COPY;
  }
  if (e instanceof RequestTimeoutError) {
    return TIMEOUT_ERROR_COPY;
  }
  if (e instanceof UnsuccessfulRequestError && e.status === 429) {
    return RATE_LIMITED_ERROR_COPY;
  }
  if (isTransientError(e)) {
    return ICLOUD_UNREACHABLE_COPY;
  }
  // Other request failures and plain ICloudErrors describe the request or
  // internal state rather than something the user can act on.
  if (
    e instanceof ICloudRequestError ||
    !(e instanceof ICloudError) ||
    e.name === 'ICloudError'
  ) {
    return GENERIC_ERROR_COPY;
  }

  return isDisplayableMessage(e.message) ? e.message : GENERIC_ERROR_COPY;
};
