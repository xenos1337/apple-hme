import browser from 'webextension-polyfill';
import ICloudClient, {
  ICloudClientContext,
  ListHmeResult,
} from './iCloudClient';
import { PopupState } from './pages/Popup/stateMachine';

export type Autofill = {
  contextMenu: boolean;
};

export type Options = {
  autofill: Autofill;
  theme?: 'light' | 'dark' | 'system';
};

export type HmeListCache = {
  clientKey: string;
  result: ListHmeResult;
  cachedAt: number;
};

// Older versions stored every webservice returned by iCloud in `webservices`;
// such states are still read, but only premiummailsettings is written now.
export type ClientState = {
  setupUrl: ICloudClient['setupUrl'];
  webservices?: ICloudClient['webservices'];
} & ICloudClientContext;

export type Store = {
  popupState: PopupState;
  clientState?: ClientState;
  iCloudHmeOptions: Options;
  theme: 'light' | 'dark' | 'system';
  hmeListCache?: HmeListCache;
};

export const DEFAULT_STORE: Pick<
  Store,
  'popupState' | 'clientState' | 'iCloudHmeOptions' | 'theme'
> = {
  popupState: PopupState.SignedOut,
  iCloudHmeOptions: {
    autofill: {
      contextMenu: true,
    },
  },
  theme: 'dark',
  clientState: undefined,
};

// Stored options may be missing or malformed; the context menu stays on
// unless it was turned off.
export const normaliseOptions = (value: unknown): Options => ({
  autofill: {
    contextMenu:
      (value as Partial<Options> | undefined)?.autofill?.contextMenu !== false,
  },
});

/**
 * Serialises a validated client for storage. Only the Hide My Email
 * webservice is kept, and the client ID of a stored session for the same
 * setup service is reused so that it does not change on every sign-in.
 */
export const toClientState = (
  client: ICloudClient,
  previous?: ClientState
): ClientState => {
  const premiummailsettings = client.webservices?.premiummailsettings;
  const { clientId, dsid } = client.context();

  return {
    setupUrl: client.setupUrl,
    ...(premiummailsettings === undefined
      ? {}
      : { webservices: { premiummailsettings } }),
    clientId:
      previous?.setupUrl === client.setupUrl && previous.clientId
        ? previous.clientId
        : clientId,
    ...(dsid === undefined ? {} : { dsid }),
  };
};

export async function getBrowserStorageValue<K extends keyof Store>(
  key: K
): Promise<Store[K]> {
  const store = await browser.storage.local.get(key);
  return store[key] as Store[K];
}

export async function setBrowserStorageValue<K extends keyof Store>(
  key: K,
  value: Store[K]
): Promise<void> {
  if (value === undefined) {
    await browser.storage.local.remove(key);
  } else {
    await browser.storage.local.set({ [key]: value });
  }
}
