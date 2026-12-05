import ICloudClient, {
  HmeEmail,
  ListHmeResult,
  PremiumMailSettings,
} from './iCloudClient';
import {
  getBrowserStorageValue,
  HmeListCache,
  setBrowserStorageValue,
} from './storage';

// The cache is persisted in extension storage so it survives popup closes and
// browser restarts. The account key prevents a previous iCloud account's
// addresses from being shown after an account switch.
const clientKey = (client: ICloudClient): string =>
  `${client.setupUrl}:${client.dsid || client.clientId}`;

// Older caches are ignored, so that addresses which have not been loaded from
// iCloud for a long time are not shown.
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type HmeListUpdate = (result: ListHmeResult) => ListHmeResult;

// The cache is read and written by one task at a time, so that each task sees
// the result of the previous one and no update is lost.
let cacheQueue: Promise<unknown> = Promise.resolve();

const queueCacheTask = <T>(task: () => Promise<T>): Promise<T> => {
  const result = cacheQueue.then(task);
  cacheQueue = result.catch(() => undefined);
  return result;
};

// Counts the address changes made in this page. A list that loaded while it
// changed may miss a change, so it is dropped.
let changeCount = 0;

// Only the stored session may write the cache, so that a request finishing
// after a sign-out cannot restore the addresses the sign-out removed.
const isStoredSession = async (client: ICloudClient): Promise<boolean> => {
  const clientState = await getBrowserStorageValue('clientState');
  return (
    clientState?.setupUrl === client.setupUrl &&
    clientState.clientId === client.clientId &&
    (clientState.dsid === undefined ||
      client.dsid === undefined ||
      clientState.dsid === client.dsid)
  );
};

const writeCache = async (
  client: ICloudClient,
  cache: HmeListCache
): Promise<void> => {
  if (!(await isStoredSession(client))) return;

  await setBrowserStorageValue('hmeListCache', cache);
  // Another part of the extension may have signed out in the meantime.
  if (!(await isStoredSession(client))) {
    await setBrowserStorageValue('hmeListCache', undefined);
  }
};

const readCache = async (
  client: ICloudClient
): Promise<HmeListCache | undefined> => {
  const cache = await getBrowserStorageValue('hmeListCache');
  if (!cache || cache.clientKey !== clientKey(client)) {
    return undefined;
  }

  const age = Date.now() - cache.cachedAt;
  return age >= 0 && age <= CACHE_MAX_AGE_MS ? cache : undefined;
};

export const getCachedHmeList = (
  client: ICloudClient
): Promise<ListHmeResult | undefined> =>
  queueCacheTask(async () => (await readCache(client))?.result);

/** Resolves to undefined when an address changed while the list loaded. */
export const refreshHmeListCache = async (
  client: ICloudClient
): Promise<ListHmeResult | undefined> => {
  const start = changeCount;
  const result = await new PremiumMailSettings(client).listHme();
  if (changeCount !== start) return undefined;

  // The loaded list is still returned when it cannot be saved.
  await queueCacheTask(() =>
    writeCache(client, {
      clientKey: clientKey(client),
      result,
      cachedAt: Date.now(),
    })
  ).catch(console.debug);
  return result;
};

export const updateCachedHmeList = (
  client: ICloudClient,
  update: HmeListUpdate
): Promise<void> => {
  // Counted at once, so that every list still loading is dropped.
  changeCount += 1;

  return queueCacheTask(async () => {
    const cache = await readCache(client);
    if (cache === undefined) return;

    // `cachedAt` is kept, as it is the time the list was loaded from iCloud.
    await writeCache(client, { ...cache, result: update(cache.result) });
  });
};

// Not queued, so that signing out removes the cache at once. Queued writes
// check the session before and after writing instead.
export const clearHmeListCache = async (): Promise<void> => {
  await setBrowserStorageValue('hmeListCache', undefined);
};

export const updateCachedEmail =
  (anonymousId: string, update: (email: HmeEmail) => HmeEmail): HmeListUpdate =>
  (result) => ({
    ...result,
    hmeEmails: result.hmeEmails.map((email) =>
      email.anonymousId === anonymousId ? update(email) : email
    ),
  });

export const removeCachedEmail =
  (anonymousId: string): HmeListUpdate =>
  (result) => ({
    ...result,
    hmeEmails: result.hmeEmails.filter(
      (email) => email.anonymousId !== anonymousId
    ),
  });

// iCloud does not return the forward-to address of a reserved address, which
// is the one selected for the account.
export const addCachedEmail =
  (hme: HmeEmail): HmeListUpdate =>
  (result) =>
    result.hmeEmails.some((email) => email.anonymousId === hme.anonymousId)
      ? result
      : {
          ...result,
          hmeEmails: [
            {
              ...hme,
              forwardToEmail:
                hme.forwardToEmail ||
                (typeof result.selectedForwardTo === 'string'
                  ? result.selectedForwardTo
                  : ''),
            },
            ...result.hmeEmails,
          ],
        };

// The forward-to address applies to every address of the account.
export const setCachedForwardTo =
  (forwardToEmail: string): HmeListUpdate =>
  (result) => ({
    ...result,
    selectedForwardTo: forwardToEmail,
    hmeEmails: result.hmeEmails.map((email) => ({ ...email, forwardToEmail })),
  });
