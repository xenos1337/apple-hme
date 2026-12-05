import browser from 'webextension-polyfill';
import { isFirefox } from '../../browserUtils';
import ICloudClient, {
  CN_SETUP_URL,
  DEFAULT_SETUP_URL,
  PremiumMailSettings,
} from '../../iCloudClient';
import { AutofillData, MessageType, sendMessageToTab } from '../../messages';
import {
  DEFAULT_STORE,
  getBrowserStorageValue,
  Options,
  setBrowserStorageValue,
  Store,
} from '../../storage';
import {
  AUTOFILL_ERROR_NOTIFICATION_COPY,
  CONTEXT_MENU_ITEM_ID,
  LOADING_COPY,
  NOTIFICATION_MESSAGE_COPY,
  NOTIFICATION_TITLE_COPY,
  SIGNED_IN_CTA_COPY,
  SIGNED_OUT_CTA_COPY,
  SIGNED_OUT_NOTIFICATION_COPY,
} from './constants';
import { clearHmeListCache } from '../../hmeCache';

const constructClient = async (): Promise<ICloudClient> => {
  const clientState = await getBrowserStorageValue('clientState');

  if (clientState === undefined) {
    console.debug('constructClient: Using default setupUrl');
    return new ICloudClient(DEFAULT_SETUP_URL);
  }

  return new ICloudClient(
    clientState.setupUrl,
    clientState.webservices,
    clientState
  );
};

const persistClientState = (client: ICloudClient): void => {
  setBrowserStorageValue('clientState', {
    setupUrl: client.setupUrl,
    webservices: client.webservices,
    ...client.context(),
  }).catch(console.debug);
};

const authenticateClient = async (client: ICloudClient): Promise<boolean> => {
  const isAuthenticated = await client.isAuthenticated();
  if (isAuthenticated) {
    persistClientState(client);
  }
  return isAuthenticated;
};

const notify = (message: string): void => {
  browser.notifications
    .create({
      type: 'basic',
      title: NOTIFICATION_TITLE_COPY,
      message,
      iconUrl: 'icon-128.png',
    })
    .catch(console.debug);
};

const performDeauthSideEffects = () => {
  setBrowserStorageValue('popupState', DEFAULT_STORE.popupState).catch(
    console.debug
  );
  setBrowserStorageValue('clientState', DEFAULT_STORE.clientState).catch(
    console.debug
  );
  clearHmeListCache().catch(console.debug);

  browser.contextMenus
    .update(CONTEXT_MENU_ITEM_ID, {
      title: SIGNED_OUT_CTA_COPY,
      enabled: false,
    })
    .catch(console.debug);
};

const performAuthSideEffects = (
  client: ICloudClient,
  options: { notification?: boolean } = {}
) => {
  const { notification = false } = options;

  persistClientState(client);

  browser.contextMenus
    .update(CONTEXT_MENU_ITEM_ID, {
      title: SIGNED_IN_CTA_COPY,
      enabled: true,
    })
    .catch(console.debug);

  notification && notify(NOTIFICATION_MESSAGE_COPY);
};

// ===== Context menu =====

const setupContextMenu = async () => {
  const options =
    (await getBrowserStorageValue('iCloudHmeOptions')) ||
    DEFAULT_STORE.iCloudHmeOptions;

  browser.contextMenus.create(
    {
      id: CONTEXT_MENU_ITEM_ID,
      title: LOADING_COPY,
      contexts: ['editable'],
      enabled: false,
      visible: options.autofill.contextMenu,
    },
    async () => {
      const client = await constructClient();
      const isAuthenticated = await authenticateClient(client);
      if (isAuthenticated) {
        performAuthSideEffects(client);
      } else {
        performDeauthSideEffects();
      }
    }
  );
};

// At any given time, there should be 1 created context menu item. We want to prevent
// the creation of multiple items that serve the same purpose (i.e. the context menu having multiple
// "Generate and reserve Hide My Email address" rows). We also want to prevent the lack of creation of one.
// Chromium persists the context menu state across browser restarts. Hence in Chromium, the context menu item is
// created once in the lifecycle of the extenstion's installation.
// On Firefox though, the context menu state is not persisted across browser restarts, meaning that the menu item
// will disappear once the user exits their browser session. For this reason, on Firefox, we create the context
// menu item each time the background script is loaded.
browser.runtime.onInstalled.addListener(setupContextMenu);

type OptionsStorageChange = {
  [K in keyof browser.Storage.StorageChange]: browser.Storage.StorageChange[K] extends unknown
    ? Options
    : browser.Storage.StorageChange[K];
};

// The following callback detects changes in the autofill config of the user
// and acts accordingly. In particular:
// * it hides the context menu item when the user un-checks the context menu option.
// * it makes the context menu item visible when the user checks the context menu option.
browser.storage.onChanged.addListener((changes, namespace) => {
  const iCloudHmeOptions = changes['iCloudHmeOptions' as keyof Store];
  if (namespace !== 'local' || iCloudHmeOptions === undefined) {
    return;
  }

  const { oldValue, newValue } = iCloudHmeOptions as OptionsStorageChange;

  if (oldValue?.autofill.contextMenu === newValue?.autofill.contextMenu) {
    // No change has been made to the context menu autofilling config.
    // There is no need to create or remove a context menu item.
    return;
  }

  browser.contextMenus
    .update(CONTEXT_MENU_ITEM_ID, {
      visible: newValue?.autofill.contextMenu,
    })
    .catch(console.debug);
});

// Upon clicking on the context menu item, we generate an email, reserve it, and emit it back to the content script
browser.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ITEM_ID) {
    return;
  }

  const messageOptions = { frameId: info.frameId };
  const sendAutofillMessage = (data: AutofillData) =>
    sendMessageToTab(MessageType.Autofill, data, tab, messageOptions);

  // Show loading state in the right input
  await sendAutofillMessage({ loading: true });

  // Failures are reported through a notification only. The page merely learns
  // that autofilling failed, so no error details can leak into it.
  const reportFailure = async (notificationMessage: string) => {
    notify(notificationMessage);
    await sendAutofillMessage({ error: true }).catch(console.debug);
  };

  let hme: string;
  try {
    const serializedUrl = info.pageUrl || tab?.url;
    const hostname = serializedUrl ? new URL(serializedUrl).hostname : '';

    const client = await constructClient();
    const isClientAuthenticated = await authenticateClient(client);

    if (!isClientAuthenticated) {
      performDeauthSideEffects();
      await reportFailure(SIGNED_OUT_NOTIFICATION_COPY);
      return;
    }

    const pms = new PremiumMailSettings(client);
    hme = await pms.generateHme();
    await pms.reserveHme(hme, hostname);
  } catch (e) {
    console.error('Failed to generate and reserve a Hide My Email address', e);
    await reportFailure(AUTOFILL_ERROR_NOTIFICATION_COPY);
    return;
  }

  // Send the generated email to the same input
  await sendAutofillMessage({ data: hme });
});

// ===== Non-blocking webrequest listeners (used for syncing the authentication state of the user) =====

// The extension needs to be in sync with the icloud.com authentication state of the browser.
// For example, when the user is authenticated we need to render the context menu item
// as enabled.
browser.webRequest.onResponseStarted.addListener(
  async (details: browser.WebRequest.OnResponseStartedDetailsType) => {
    const { statusCode, url } = details;
    if (statusCode < 200 && statusCode > 299) {
      console.debug('Request failed', details);
      return;
    }

    const setupUrl = url.split('/accountLogin')[0] as ICloudClient['setupUrl'];
    const client = new ICloudClient(setupUrl);
    const isAuthenticated = await authenticateClient(client);
    if (isAuthenticated) {
      performAuthSideEffects(client, { notification: true });
    }
  },
  {
    urls: [
      `${DEFAULT_SETUP_URL}/accountLogin*`,
      `${CN_SETUP_URL}/accountLogin*`,
    ],
  },
  []
);

// When the user signs out of their account through icloud.com, we should
// perform various side effects (e.g. disabling the context menu item)
browser.webRequest.onResponseStarted.addListener(
  async (details: browser.WebRequest.OnResponseStartedDetailsType) => {
    const { statusCode } = details;
    if (statusCode < 200 && statusCode > 299) {
      console.debug('Request failed', details);
      return;
    }

    performDeauthSideEffects();
  },
  {
    urls: [`${DEFAULT_SETUP_URL}/logout*`, `${CN_SETUP_URL}/logout*`],
  },
  []
);

// ===== Post installation hooks =====

// Sync the extension with the authentication state of the browser.
// If the user is already authenticated, they should not need to
// log out and log back in in order to get the extension working.
browser.runtime.onInstalled.addListener(
  async (details: browser.Runtime.OnInstalledDetailsType) => {
    if (['install', 'update'].includes(details.reason)) {
      const client = await constructClient();
      const isAuthenticated = await authenticateClient(client);
      if (isAuthenticated) {
        performAuthSideEffects(client, { notification: true });
      } else {
        performDeauthSideEffects();
      }
    }
  }
);

// Present the user with a getting-started guide.
browser.runtime.onInstalled.addListener(
  async (details: browser.Runtime.OnInstalledDetailsType) => {
    const userguideUrl = browser.runtime.getURL('userguide.html');

    if (details.reason === 'install') {
      browser.tabs.create({ url: userguideUrl }).catch(console.debug);
    }
  }
);

// Older versions stored per-address XPaths under `hme_xpath_*` keys. They are
// no longer used, so remove them once after an update.
const removeStaleXPathKeys = async () => {
  const store = await browser.storage.local.get(null);
  const staleKeys = Object.keys(store).filter((key) =>
    key.startsWith('hme_xpath_')
  );
  if (staleKeys.length > 0) {
    await browser.storage.local.remove(staleKeys);
  }
};

browser.runtime.onInstalled.addListener(
  (details: browser.Runtime.OnInstalledDetailsType) => {
    if (details.reason === 'update') {
      removeStaleXPathKeys().catch(console.debug);
    }
  }
);

// On Firefox the context menu state is not persisted across browser restarts, meaning that the menu item
// will disappear once the user quits their browser. Hence on Firefox, we create the context
// menu item each time the background script is loaded.
isFirefox && setupContextMenu();
