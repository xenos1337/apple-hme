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
  AUTOFILL_UNAVAILABLE_NOTIFICATION_COPY,
  CONTEXT_MENU_ITEM_ID,
  DEFAULT_LABEL_COPY,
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

// Validates the stored session or, when there is none, looks for a signed-in
// account on Apple's default and China setup services.
const checkSession = async (): Promise<{
  authState: AuthState;
  client?: ICloudClient;
}> => {
  const clientState = await getBrowserStorageValue('clientState');
  let session: { authState: AuthState; client?: ICloudClient };
  if (clientState === undefined) {
    session = await detectAuthenticatedClient();
  } else {
    const client = clientFromState(clientState);
    session = { authState: await client.getAuthState(), client };
  }

  // Without access to iCloud, failed requests say nothing about the session.
  if (session.authState === 'signedOut' && !(await hasICloudAccess())) {
    return { authState: 'unknown' };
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

// Menu items persist across browser restarts in Chromium and, for Firefox
// event pages, across browser and extension restarts. The item is therefore
// only created from runtime.onInstalled; creating it at the top level would
// repeat on every wake of the background script.
let contextMenuReady: Promise<void> = Promise.resolve();

const CONTEXT_MENU_STATES = {
  signedIn: { title: SIGNED_IN_CTA_COPY, enabled: true },
  signedOut: { title: SIGNED_OUT_CTA_COPY, enabled: false },
};

const createContextMenu = (): Promise<void> => {
  contextMenuReady = (async () => {
    // Firefox for Android has no context menus.
    if (!browser.contextMenus) {
      return;
    }

    const [options, clientState] = await Promise.all([
      getBrowserStorageValue('iCloudHmeOptions'),
      getBrowserStorageValue('clientState'),
    ]);

    await browser.contextMenus.removeAll();
    await new Promise<void>((resolve) => {
      browser.contextMenus.create(
        {
          id: CONTEXT_MENU_ITEM_ID,
          ...(clientState === undefined
            ? CONTEXT_MENU_STATES.signedOut
            : CONTEXT_MENU_STATES.signedIn),
          contexts: ['editable'],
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
// the user out.
const syncAuthState = async (
  options: { notifyIfNewSession?: boolean } = {}
): Promise<void> => {
  const { authState, client } = await checkSession();

  if (authState === 'authenticated' && client !== undefined) {
    await performAuthSideEffects(client, options);
  } else if (authState === 'signedOut') {
    await performDeauthSideEffects();
  }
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
  // frame only and are tied to the field it picks for this request.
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
  // alone.
  if (!(await hasICloudAccess())) {
    notify(ICLOUD_ACCESS_NOTIFICATION_COPY);
    return;
  }

  try {
    await autofillNewAddress({ tabId: tab.id, frameId, documentUrl });
  } catch (e) {
    console.error('Failed to autofill a Hide My Email address', e);
    notify(AUTOFILL_ERROR_NOTIFICATION_COPY);
  }
};

if (browser.contextMenus) {
  browser.contextMenus.onClicked.addListener(onContextMenuClicked);
}

// ===== Non-blocking webrequest listeners (used for syncing the authentication state of the user) =====

// These requests only trigger a check with iCloud, so requests that other
// websites make to these URLs cannot change the stored session. The checks run
// one at a time, so a slow sign-out check cannot undo a later sign-in.
let authChain: Promise<void> = Promise.resolve();

// The extension needs to be in sync with the icloud.com authentication state of the browser.
// For example, when the user is authenticated we need to render the context menu item
// as enabled.
browser.webRequest.onResponseStarted.addListener(
  ({ url, statusCode }) => {
    if (statusCode < 200 || statusCode > 299) {
      return;
    }

    const setupUrl = url.split('/accountLogin')[0] as ICloudClient['setupUrl'];
    authChain = authChain.then(() => syncSignIn(setupUrl)).catch(console.debug);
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
// perform various side effects (e.g. disabling the context menu item). The
// stored session is only dropped once iCloud confirms that it has ended.
browser.webRequest.onResponseStarted.addListener(
  ({ statusCode }) => {
    if (statusCode < 200 || statusCode > 299) {
      return;
    }

    authChain = authChain.then(() => syncAuthState()).catch(console.debug);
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
browser.runtime.onInstalled.addListener(async ({ reason }) => {
  // Present the user with a getting-started guide.
  if (reason === 'install') {
    browser.tabs.create({ url: USER_GUIDE_URL }).catch(console.debug);
  }

  // Older versions added header rules as dynamic rules, which persist across
  // updates and applied to requests from any website.
  if (reason === 'update') {
    removeDynamicRules().catch(console.debug);
  }

  await createContextMenu();

  if (reason === 'install' || reason === 'update') {
    await syncAuthState({
      notifyIfNewSession: reason === 'install',
    }).catch(console.debug);
  }
});

// Re-check the session when the browser starts, so that sign-ins and
// sign-outs that happened while it was closed, or a session that could not be
// confirmed earlier because iCloud was unreachable, are picked up.
browser.runtime.onStartup.addListener(() => {
  syncAuthState().catch(console.debug);
});
