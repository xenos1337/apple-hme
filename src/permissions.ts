import browser from 'webextension-polyfill';

// Must match `host_permissions` in manifest.json.
export const ICLOUD_ORIGINS = [
  'https://*.icloud.com/*',
  'https://*.icloud.com.cn/*',
];

// Users can withdraw this access; if the browser cannot tell, assume access.
export const hasICloudAccess = (): Promise<boolean> =>
  browser.permissions.contains({ origins: ICLOUD_ORIGINS }).catch((e) => {
    console.debug('Could not check the iCloud access', e);
    return true;
  });

// Only prompts during a user action: call in a click handler before awaiting.
export const requestICloudAccess = (): Promise<boolean> =>
  browser.permissions.request({ origins: ICLOUD_ORIGINS });
