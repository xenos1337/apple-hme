import browser from 'webextension-polyfill';

// The iCloud sites the extension talks to. They must match the
// `host_permissions` in manifest.json.
export const ICLOUD_ORIGINS = [
  'https://*.icloud.com/*',
  'https://*.icloud.com.cn/*',
];

/**
 * Whether the extension may access iCloud. Users can withdraw this access:
 * Firefox lets them revoke it in the add-ons manager, and Chromium lets them
 * limit site access to clicks or to specific sites. Without it, requests to
 * iCloud carry no cookies and the header rules do not apply, so they fail
 * whether or not the user is signed in. When the browser cannot tell, access
 * is assumed, so that the requests are tried as before.
 */
export const hasICloudAccess = (): Promise<boolean> =>
  browser.permissions.contains({ origins: ICLOUD_ORIGINS }).catch((e) => {
    console.debug('Could not check the iCloud access', e);
    return true;
  });

/**
 * Asks the user for access to iCloud. Browsers only show the prompt during a
 * user action, so this must be called directly in a click handler, before
 * anything is awaited. Firefox may close the popup while it prompts; the
 * access is granted all the same.
 */
export const requestICloudAccess = (): Promise<boolean> =>
  browser.permissions.request({ origins: ICLOUD_ORIGINS });
