import browser from 'webextension-polyfill';

export const CONTEXT_MENU_ITEM_ID = browser.runtime.id.concat(
  '/',
  'hme_generation_and_reservation'
);

export const SIGNED_OUT_CTA_COPY = 'Please sign-in to iCloud';
export const SIGNED_IN_CTA_COPY = 'Generate and reserve Hide My Email address';
export const ICLOUD_ACCESS_CTA_COPY =
  'Allow iCloud access in the extension popup';
export const ICLOUD_ACCESS_NOTIFICATION_COPY =
  'Allow iCloud access in the extension popup to create addresses.';
export const NOTIFICATION_MESSAGE_COPY = 'Apple Hide My Email is ready to use!';
export const NOTIFICATION_TITLE_COPY = 'Apple Hide My Email';
export const SIGNED_OUT_NOTIFICATION_COPY =
  'Sign in to iCloud to create Hide My Email addresses.';
export const AUTOFILL_ERROR_NOTIFICATION_COPY =
  "Couldn't create a Hide My Email address. Please try again.";
export const ICLOUD_UNREACHABLE_COPY =
  "Couldn't reach iCloud. Check your connection and try again.";
export const UNSUPPORTED_FIELD_NOTIFICATION_COPY =
  'No supported email field here. Right-click a text or email field and try again.';
export const AUTOFILL_UNAVAILABLE_NOTIFICATION_COPY =
  "Can't fill fields on this page. Use the toolbar button to create an address instead.";
export const AUTOFILL_PENDING_NOTIFICATION_COPY =
  'Already creating an address for this page…';
export const FIELD_TOO_SHORT_NOTIFICATION_COPY =
  'This field is too short for a Hide My Email address, so none was created.';
export const UNFILLED_ADDRESS_NOTIFICATION_COPY = (address: string): string =>
  `Created ${address} but couldn't fill it. Find it in the extension's Addresses list.`;
// The label of addresses created outside websites, such as in the user guide.
export const DEFAULT_LABEL_COPY = 'Apple Hide My Email';
