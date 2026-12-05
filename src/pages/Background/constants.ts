import browser from 'webextension-polyfill';

export const CONTEXT_MENU_ITEM_ID = browser.runtime.id.concat(
  '/',
  'hme_generation_and_reservation'
);

export const SIGNED_OUT_CTA_COPY = 'Please sign-in to iCloud';
export const SIGNED_IN_CTA_COPY = 'Generate and reserve Hide My Email address';
export const NOTIFICATION_MESSAGE_COPY = 'Apple Hide My Email is ready to use!';
export const NOTIFICATION_TITLE_COPY = 'Apple Hide My Email';
export const SIGNED_OUT_NOTIFICATION_COPY =
  'Sign in to iCloud to create Hide My Email addresses.';
export const AUTOFILL_ERROR_NOTIFICATION_COPY =
  "Couldn't create a Hide My Email address. Please try again.";
export const ICLOUD_UNREACHABLE_COPY =
  "Couldn't reach iCloud. Check your connection and try again.";
