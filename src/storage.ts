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
} & {
  [K in `hme_target_${string}`]?: string;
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Stored options may be missing fields or be malformed, so they are merged
// with the defaults before being read.
export const normaliseOptions = (value: unknown): Options => {
  const options = isRecord(value) ? value : {};
  const autofill = isRecord(options.autofill) ? options.autofill : {};

  return {
    ...(options as Partial<Options>),
    autofill: {
      contextMenu:
        typeof autofill.contextMenu === 'boolean'
          ? autofill.contextMenu
          : DEFAULT_STORE.iCloudHmeOptions.autofill.contextMenu,
    },
  };
};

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
): Promise<Store[K]>;
export async function getBrowserStorageValue(key: string): Promise<unknown> {
  const store = await browser.storage.local.get(key);
  return store[key];
}

export async function setBrowserStorageValue<K extends keyof Store>(
  key: K,
  value: Store[K]
): Promise<void>;
export async function setBrowserStorageValue(
  key: string,
  value: unknown
): Promise<void> {
  if (value === undefined) {
    await browser.storage.local.remove(key);
  } else {
    await browser.storage.local.set({ [key]: value });
  }
}
