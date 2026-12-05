import browser from 'webextension-polyfill';
import ICloudClient, {
  AuthState,
  CN_SETUP_URL,
  DEFAULT_SETUP_URL,
  detectAuthenticatedClient,
  HmeEmail,
  isTransientError,
  PremiumMailSettings,
} from '../../iCloudClient';
import {
  AutofillData,
  getContentScript,
  MessageType,
  sendMessageToContentScript,
} from '../../messages';
import {
  ClientState,
  DEFAULT_STORE,
  getBrowserStorageValue,
  normaliseOptions,
  setBrowserStorageValue,
  Store,
  toClientState,
} from '../../storage';
import {
  AUTOFILL_ERROR_NOTIFICATION_COPY,
  AUTOFILL_PENDING_NOTIFICATION_COPY,
  AUTOFILL_UNAVAILABLE_NOTIFICATION_COPY,
  CONTEXT_MENU_ITEM_ID,
  DEFAULT_LABEL_COPY,
  FIELD_TOO_SHORT_NOTIFICATION_COPY,
  ICLOUD_ACCESS_CTA_COPY,
  ICLOUD_ACCESS_NOTIFICATION_COPY,
  ICLOUD_UNREACHABLE_COPY,
  NOTIFICATION_MESSAGE_COPY,
  NOTIFICATION_TITLE_COPY,
  SIGNED_IN_CTA_COPY,
  SIGNED_OUT_CTA_COPY,
  SIGNED_OUT_NOTIFICATION_COPY,
  UNFILLED_ADDRESS_NOTIFICATION_COPY,
  UNSUPPORTED_FIELD_NOTIFICATION_COPY,
} from './constants';
import {
  addCachedEmail,
  clearHmeListCache,
  updateCachedHmeList,
} from '../../hmeCache';
import { ensureHeaderRules, removeDynamicRules } from '../../headerRules';
import { hasICloudAccess } from '../../permissions';

const clientFromState = (clientState: ClientState): ICloudClient =>
  new ICloudClient(clientState.setupUrl, clientState.webservices, clientState);

// Without access to iCloud, its requests fail whether or not the user is
// signed in, so they say nothing about the session. The session is then
// reported as 'noAccess' and left as it is.
type SessionState = AuthState | 'noAccess';

// Validates the stored session or, when there is none, looks for a signed-in
// account on Apple's default and China setup services.
const checkSession = async (): Promise<{
  authState: SessionState;
  client?: ICloudClient;
}> => {
  if (!(await hasICloudAccess())) {
    return { authState: 'noAccess' };
  }

  const clientState = await getBrowserStorageValue('clientState');
  let session: { authState: AuthState; client?: ICloudClient };
  if (clientState === undefined) {
    session = await detectAuthenticatedClient();
  } else {
    const client = clientFromState(clientState);
    session = { authState: await client.getAuthState(), client };
  }

  // Access may have been withdrawn while the session was checked.
  if (session.authState === 'signedOut' && !(await hasICloudAccess())) {
    return { authState: 'noAccess' };
  }
  return session;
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

// ===== Context menu =====

const USER_GUIDE_URL = browser.runtime.getURL('userguide.html');

const isUserGuideUrl = (url: string): boolean =>
  url.split(/[?#]/)[0] === USER_GUIDE_URL;

const isWebUrl = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

// The menu is offered on websites and in the user guide's demo, but not on
// browser pages or in the extension's popup. Both Chromium and Firefox accept
// the extension's own scheme in these patterns, and match them against the
// URL of the frame that was right-clicked.
const CONTEXT_MENU_DOCUMENT_URL_PATTERNS = [
  'http://*/*',
  'https://*/*',
  `${USER_GUIDE_URL}*`,
];

// Menu items persist across browser restarts in Chromium and, for Firefox
// event pages, across browser and extension restarts. The item is therefore
// only created from runtime.onInstalled; creating it at the top level would
// repeat on every wake of the background script.
let contextMenuReady: Promise<void> = Promise.resolve();

const CONTEXT_MENU_STATES = {
  signedIn: { title: SIGNED_IN_CTA_COPY, enabled: true },
  signedOut: { title: SIGNED_OUT_CTA_COPY, enabled: false },
  noAccess: { title: ICLOUD_ACCESS_CTA_COPY, enabled: false },
};

// The menu item that matches the access to iCloud and the stored session.
const currentContextMenuState = async (): Promise<
  (typeof CONTEXT_MENU_STATES)[keyof typeof CONTEXT_MENU_STATES]
> => {
  const [hasAccess, clientState] = await Promise.all([
    hasICloudAccess(),
    getBrowserStorageValue('clientState'),
  ]);
  if (!hasAccess) {
    return CONTEXT_MENU_STATES.noAccess;
  }
  return clientState === undefined
    ? CONTEXT_MENU_STATES.signedOut
    : CONTEXT_MENU_STATES.signedIn;
};

const createContextMenu = (): Promise<void> => {
  contextMenuReady = (async () => {
    // Firefox for Android has no context menus.
    if (!browser.contextMenus) {
      return;
    }

    const [options, menuState] = await Promise.all([
      getBrowserStorageValue('iCloudHmeOptions'),
      currentContextMenuState(),
    ]);

    await browser.contextMenus.removeAll();
    await new Promise<void>((resolve) => {
      browser.contextMenus.create(
        {
          id: CONTEXT_MENU_ITEM_ID,
          ...menuState,
          contexts: ['editable'],
          documentUrlPatterns: CONTEXT_MENU_DOCUMENT_URL_PATTERNS,
          visible: normaliseOptions(options).autofill.contextMenu,
        },
        () => {
          const error = browser.runtime.lastError;
          if (error) {
            console.debug('Failed to create the context menu item', error);
          }
          resolve();
        }
      );
    });
  })().catch(console.debug);

  return contextMenuReady;
};

const updateContextMenu = async (
  properties: browser.Menus.UpdateUpdatePropertiesType
): Promise<void> => {
  if (!browser.contextMenus) {
    return;
  }

  await contextMenuReady;
  await browser.contextMenus
    .update(CONTEXT_MENU_ITEM_ID, properties)
    .catch(console.debug);
};

const refreshContextMenu = async (): Promise<void> => {
  await updateContextMenu(await currentContextMenuState());
};

// ===== Authentication state =====

const performDeauthSideEffects = async (): Promise<void> => {
  await Promise.all([
    setBrowserStorageValue('popupState', DEFAULT_STORE.popupState).catch(
      console.debug
    ),
    setBrowserStorageValue('clientState', DEFAULT_STORE.clientState).catch(
      console.debug
    ),
    clearHmeListCache().catch(console.debug),
    updateContextMenu(CONTEXT_MENU_STATES.signedOut),
  ]);
};

// Stores a validated session and enables the context menu. With
// `notifyIfNewSession`, the "ready to use" notification is shown only when no
// session was stored before, so repeated sign-ins and updates stay silent.
const performAuthSideEffects = async (
  client: ICloudClient,
  options: { notifyIfNewSession?: boolean } = {}
): Promise<void> => {
  const { notifyIfNewSession = false } = options;

  const previous = await getBrowserStorageValue('clientState');
  await setBrowserStorageValue('clientState', toClientState(client, previous));
  await updateContextMenu(CONTEXT_MENU_STATES.signedIn);

  if (notifyIfNewSession && previous === undefined) {
    notify(NOTIFICATION_MESSAGE_COPY);
  }
};

// Brings the stored session and the context menu in line with iCloud. When
// iCloud cannot be reached nothing changes, so a network problem never signs
// the user out. Without access to iCloud, only the menu item changes.
const syncAuthState = async (
  options: { notifyIfNewSession?: boolean } = {}
): Promise<SessionState> => {
  const { authState, client } = await checkSession();

  if (authState === 'authenticated' && client !== undefined) {
    await performAuthSideEffects(client, options);
  } else if (authState === 'signedOut') {
    await performDeauthSideEffects();
  } else if (authState === 'noAccess') {
    await updateContextMenu(CONTEXT_MENU_STATES.noAccess);
  }

  return authState;
};

// Called after the user signs in on icloud.com through `setupUrl`. Only a
// confirmed session is stored; a failed check leaves the current state as is.
const syncSignIn = async (
  setupUrl: ICloudClient['setupUrl']
): Promise<void> => {
  const client = new ICloudClient(setupUrl);
  if ((await client.getAuthState()) === 'authenticated') {
    await performAuthSideEffects(client, { notifyIfNewSession: true });
  }
};

// Called after the user signs out on icloud.com. The stored session is only
// dropped once iCloud confirms that it has ended, so the request alone never
// signs the user out.
const syncSignOut = async (): Promise<void> => {
  const clientState = await getBrowserStorageValue('clientState');
  if (clientState === undefined) {
    return;
  }

  if ((await checkSession()).authState === 'signedOut') {
    await performDeauthSideEffects();
  }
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

  const wasVisible = normaliseOptions(iCloudHmeOptions.oldValue).autofill
    .contextMenu;
  const isVisible = normaliseOptions(iCloudHmeOptions.newValue).autofill
    .contextMenu;

  if (wasVisible === isVisible) {
    // No change has been made to the context menu autofilling config.
    return;
  }

  updateContextMenu({ visible: isVisible }).catch(console.debug);
});

// Chrome stops an idle service worker after 30 seconds, even while it waits
// for iCloud, and Firefox suspends an idle event page. Calling an extension
// API resets the idle timer in both, so one is called regularly while an
// address is being created.
const KEEP_ALIVE_INTERVAL_MS = 20 * 1000;

const keepAlive = (): (() => void) => {
  const interval = setInterval(() => {
    browser.runtime.getPlatformInfo().catch(console.debug);
  }, KEEP_ALIVE_INTERVAL_MS);
  return () => clearInterval(interval);
};

// The frames, by tab and frame ID, for which an address is being created, so
// that clicking the menu item again meanwhile does not reserve another one.
const pendingAutofills = new Set<string>();

// Addresses are labelled with the website they are for. Other pages, such as
// the user guide, get a neutral label, so that no extension URL is sent.
const labelFor = (url: string): string =>
  isWebUrl(url) ? new URL(url).hostname : DEFAULT_LABEL_COPY;

type AutofillTarget = {
  tabId: number;
  frameId: number;
  documentUrl: string;
};

// Generates and reserves an address and fills it into the right-clicked
// field. A reserved address is never lost: it is added to the popup's cache,
// and when it cannot be filled, the user is told which address was created.
const autofillNewAddress = async ({
  tabId,
  frameId,
  documentUrl,
}: AutofillTarget): Promise<void> => {
  // The content script is injected once, into the document that was
  // right-clicked; the user guide runs it already. Later messages go to that
  // document only and are tied to the field it picks for this request.
  const target = await getContentScript(tabId, frameId, documentUrl);
  if (target === undefined) {
    notify(AUTOFILL_UNAVAILABLE_NOTIFICATION_COPY);
    return;
  }

  const requestId = crypto.randomUUID();
  const sendAutofillMessage = (data: AutofillData) =>
    sendMessageToContentScript(target, MessageType.Autofill, data);

  // Show loading state in the right input. Without a supported field, stop
  // before an address is generated and reserved.
  const loading = await sendAutofillMessage({ loading: true, requestId });
  if (!loading.ok) {
    notify(
      loading.reason === 'unreachable'
        ? AUTOFILL_UNAVAILABLE_NOTIFICATION_COPY
        : UNSUPPORTED_FIELD_NOTIFICATION_COPY
    );
    return;
  }

  // Failures are reported through a notification only. The page merely learns
  // that autofilling failed, so no error details can leak into it.
  const reportFailure = async (notificationMessage: string) => {
    notify(notificationMessage);
    await sendAutofillMessage({ error: true, requestId });
  };

  let client: ICloudClient;
  let hme: string;
  let reserved: HmeEmail;
  try {
    const session = await checkSession();

    if (session.authState === 'noAccess') {
      await reportFailure(ICLOUD_ACCESS_NOTIFICATION_COPY);
      return;
    }

    if (session.authState === 'signedOut') {
      await performDeauthSideEffects();
      await reportFailure(SIGNED_OUT_NOTIFICATION_COPY);
      return;
    }

    if (session.authState !== 'authenticated' || session.client === undefined) {
      await reportFailure(ICLOUD_UNREACHABLE_COPY);
      return;
    }

    client = session.client;
    await performAuthSideEffects(client).catch(console.debug);

    const pms = new PremiumMailSettings(client);
    hme = await pms.generateHme();

    // An address that does not fit into the field is not reserved.
    if (loading.maxLength !== undefined && hme.length > loading.maxLength) {
      await reportFailure(FIELD_TOO_SHORT_NOTIFICATION_COPY);
      return;
    }

    reserved = await pms.reserveHme(hme, labelFor(documentUrl));
  } catch (e) {
    console.error('Failed to generate and reserve a Hide My Email address', e);
    await reportFailure(
      isTransientError(e)
        ? ICLOUD_UNREACHABLE_COPY
        : AUTOFILL_ERROR_NOTIFICATION_COPY
    );
    return;
  }

  // The address is reserved even if it cannot be added to the cache.
  const cacheUpdate = updateCachedHmeList(
    client,
    addCachedEmail(reserved)
  ).catch(console.debug);

  // Send the reserved address to the same field. The field may be gone, or
  // the page may have navigated away or been closed in the meantime.
  const filled = await sendAutofillMessage({ data: hme, requestId });
  if (!filled.ok) {
    notify(UNFILLED_ADDRESS_NOTIFICATION_COPY(hme));
  }

  await cacheUpdate;
};

// Upon clicking on the context menu item, we generate an address, reserve it,
// and fill it into the right-clicked field.
const onContextMenuClicked = async (
  info: browser.Menus.OnClickData,
  tab: browser.Tabs.Tab | undefined
): Promise<void> => {
  if (info.menuItemId !== CONTEXT_MENU_ITEM_ID) {
    return;
  }

  // Chromium and Firefox only report `frameUrl` for clicks in a subframe.
  const frameId = info.frameId ?? 0;
  const documentUrl =
    (frameId === 0 ? undefined : info.frameUrl) ?? info.pageUrl ?? '';

  // Clicks outside a tab, such as in the extension's popup, come without a
  // tab or with tab ID -1, or in Firefox with the active tab but the URL of
  // the popup. Browser and other extension pages cannot be filled either.
  if (
    tab?.id === undefined ||
    tab.id < 0 ||
    !(isWebUrl(documentUrl) || isUserGuideUrl(documentUrl))
  ) {
    notify(AUTOFILL_UNAVAILABLE_NOTIFICATION_COPY);
    return;
  }

  // Without access to iCloud no address can be created, so the field is left
  // alone. The menu item may not have been updated yet when access was
  // withdrawn.
  if (!(await hasICloudAccess())) {
    notify(ICLOUD_ACCESS_NOTIFICATION_COPY);
    await refreshContextMenu();
    return;
  }

  const pendingKey = `${tab.id}:${frameId}`;
  if (pendingAutofills.has(pendingKey)) {
    notify(AUTOFILL_PENDING_NOTIFICATION_COPY);
    return;
  }

  pendingAutofills.add(pendingKey);
  const stopKeepAlive = keepAlive();
  try {
    await autofillNewAddress({ tabId: tab.id, frameId, documentUrl });
  } catch (e) {
    console.error('Failed to autofill a Hide My Email address', e);
    notify(AUTOFILL_ERROR_NOTIFICATION_COPY);
  } finally {
    stopKeepAlive();
    pendingAutofills.delete(pendingKey);
  }
};

if (browser.contextMenus) {
  browser.contextMenus.onClicked.addListener(onContextMenuClicked);
}

// ===== Non-blocking webrequest listeners (used for syncing the authentication state of the user) =====

type AuthRequestDetails = browser.WebRequest.OnResponseStartedDetailsType;

const ICLOUD_WEB_HOSTS = ['icloud.com', 'icloud.com.cn'];

// Opaque origins, such as those of sandboxed frames, are reported as 'null',
// which is not a valid URL and is therefore rejected.
const isICloudWebPage = (value: string): boolean => {
  try {
    const { protocol, hostname } = new URL(value);
    return (
      protocol === 'https:' &&
      ICLOUD_WEB_HOSTS.some(
        (host) => hostname === host || hostname.endsWith(`.${host}`)
      )
    );
  } catch {
    return false;
  }
};

// Any website can make the browser request these iCloud URLs, for example
// through an image in a sandboxed frame, for which Chrome checks host access
// against the request URL only. Only sign-ins and sign-outs made by the
// icloud.com web app in a regular browsing context are therefore trusted.
const isICloudWebAppRequest = async (
  details: AuthRequestDetails
): Promise<boolean> => {
  const { statusCode, method, tabId, cookieStoreId, incognito } = details;

  // Failed requests do not change the session.
  if (statusCode < 200 || statusCode > 299) {
    return false;
  }

  // icloud.com signs in and out with POST requests. Other methods, such as
  // GET for images or Firefox's OPTIONS preflights, are ignored.
  if (method !== 'POST') {
    return false;
  }

  // Requests outside a tab, such as those of workers or other extensions,
  // are ignored.
  if (tabId < 0) {
    return false;
  }

  // The request must come from an icloud.com page. Chrome reports its origin
  // in `initiator` (left out when the extension cannot access it), Firefox
  // its URL in `originUrl` and `documentUrl`.
  const sources = [
    details.initiator,
    details.originUrl,
    details.documentUrl,
  ].filter((source): source is string => typeof source === 'string');
  if (sources.length === 0 || !sources.every(isICloudWebPage)) {
    return false;
  }

  // The extension uses the default cookie store, so Firefox container tabs
  // have sessions of their own.
  if (cookieStoreId !== undefined && cookieStoreId !== 'firefox-default') {
    return false;
  }

  // So do private windows. Firefox reports this in `incognito`; Chrome does
  // not, so the tab is looked up there.
  if (incognito !== undefined) {
    return !incognito;
  }
  try {
    return !(await browser.tabs.get(tabId)).incognito;
  } catch {
    return false;
  }
};

// Session checks triggered by icloud.com run one at a time and in order, so a
// slow sign-out check cannot undo a later sign-in. An event that arrives while
// a check of the same kind is still waiting shares that check, so a burst of
// requests costs at most one check beyond the one that is running.
let authSyncQueue: Promise<void> = Promise.resolve();
const waitingAuthSyncs = new Map<string, Promise<void>>();

const queueAuthSync = (
  key: string,
  sync: () => Promise<void>
): Promise<void> => {
  const waiting = waitingAuthSyncs.get(key);
  if (waiting !== undefined) {
    return waiting;
  }

  const run = authSyncQueue
    .then(() => {
      // From now on this check may miss newer events, which queue another.
      waitingAuthSyncs.delete(key);
      return sync();
    })
    .catch(console.debug);
  waitingAuthSyncs.set(key, run);
  authSyncQueue = run;
  return run;
};

// The extension needs to be in sync with the icloud.com authentication state of the browser.
// For example, when the user is authenticated we need to render the context menu item
// as enabled.
browser.webRequest.onResponseStarted.addListener(
  async (details: AuthRequestDetails) => {
    if (!(await isICloudWebAppRequest(details))) {
      return;
    }

    const setupUrl = details.url.split(
      '/accountLogin'
    )[0] as ICloudClient['setupUrl'];
    await queueAuthSync(`signIn:${setupUrl}`, () => syncSignIn(setupUrl));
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
  async (details: AuthRequestDetails) => {
    if (!(await isICloudWebAppRequest(details))) {
      return;
    }

    await queueAuthSync('signOut', syncSignOut);
  },
  {
    urls: [`${DEFAULT_SETUP_URL}/logout*`, `${CN_SETUP_URL}/logout*`],
  },
  []
);

// ===== Lifecycle hooks =====

// The header rules for iCloud requests are session rules, which the browser
// clears when it closes, so they are installed whenever this script starts.
ensureHeaderRules().catch(console.debug);

// Create the context menu item and, on install and update, sync the extension
// with the authentication state of the browser. If the user is already
// authenticated, they should not need to log out and log back in in order to
// get the extension working. Browser and shared-module updates only need the
// menu item; the session is checked by runtime.onStartup.
browser.runtime.onInstalled.addListener(
  async (details: browser.Runtime.OnInstalledDetailsType) => {
    await createContextMenu();

    if (details.reason === 'install' || details.reason === 'update') {
      await syncAuthState({
        notifyIfNewSession: details.reason === 'install',
      }).catch(console.debug);
    }
  }
);

// Re-check the session when the browser starts, so that sign-ins and
// sign-outs that happened while it was closed, or a session that could not be
// confirmed earlier because iCloud was unreachable, are picked up.
browser.runtime.onStartup.addListener(() => {
  syncAuthState().catch(console.debug);
});

// Once the user allows access to iCloud, for example from the popup, the
// header rules, the menu item and the session are brought up to date. When
// access is withdrawn, only the menu item changes: the stored session and
// addresses are kept for when access is allowed again.
browser.permissions.onAdded.addListener(() => {
  queueAuthSync('accessChange', async () => {
    if (!(await hasICloudAccess())) {
      return;
    }
    await ensureHeaderRules().catch(console.debug);
    await refreshContextMenu();
    await syncAuthState({ notifyIfNewSession: true });
  });
});

browser.permissions.onRemoved.addListener(() => {
  refreshContextMenu().catch(console.debug);
});

// Present the user with a getting-started guide.
browser.runtime.onInstalled.addListener(
  async (details: browser.Runtime.OnInstalledDetailsType) => {
    const userguideUrl = browser.runtime.getURL('userguide.html');

    if (details.reason === 'install') {
      browser.tabs.create({ url: userguideUrl }).catch(console.debug);
    }
  }
);

// Older versions stored per-address XPaths under `hme_xpath_*` keys and the
// last right-clicked field under `hme_target_*` keys. They are no longer used,
// so remove them once after an update.
const STALE_KEY_PREFIXES = ['hme_xpath_', 'hme_target_'];

const removeStaleKeys = async () => {
  const store = await browser.storage.local.get(null);
  const staleKeys = Object.keys(store).filter((key) =>
    STALE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
  if (staleKeys.length > 0) {
    await browser.storage.local.remove(staleKeys);
  }
};

browser.runtime.onInstalled.addListener(
  (details: browser.Runtime.OnInstalledDetailsType) => {
    if (details.reason === 'update') {
      removeStaleKeys().catch(console.debug);
    }
  }
);

// Older versions added header rules as dynamic rules, which persist across
// updates and applied to requests from any website. They are removed after
// an update and, in case that failed, whenever the browser starts.
browser.runtime.onInstalled.addListener(
  (details: browser.Runtime.OnInstalledDetailsType) => {
    if (details.reason === 'update') {
      removeDynamicRules().catch(console.debug);
    }
  }
);

browser.runtime.onStartup.addListener(() => {
  removeDynamicRules().catch(console.debug);
});
