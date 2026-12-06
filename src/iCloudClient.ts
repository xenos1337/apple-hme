import { v4 as uuidv4 } from 'uuid';
import { ensureHeaderRules } from './headerRules';

// Class names are mangled by the production minifier, so every error class
// sets its `name` explicitly instead of relying on `new.target.name`.
export class ICloudError extends Error {
  name = 'ICloudError';
}

// A failed request. Messages never contain the URL, which carries the dsid
// and clientId.
export class ICloudRequestError extends ICloudError {
  name = 'ICloudRequestError';
}

export class UnsuccessfulRequestError extends ICloudRequestError {
  name = 'UnsuccessfulRequestError';

  constructor(readonly status: number) {
    super(`iCloud request failed (HTTP ${status})`);
  }
}

export class RequestTimeoutError extends ICloudRequestError {
  name = 'RequestTimeoutError';
}

export class AuthenticationError extends ICloudError {
  name = 'AuthenticationError';
}

// A Hide My Email request that iCloud refused or answered unexpectedly.
export class HmeError extends ICloudError {
  name = 'HmeError';
}

// 403 is left out: it is likely what iCloud answers if the header rules fail.
const AUTH_ERROR_STATUSES = [401, 421, 450];

export const isAuthError = (e: unknown): boolean =>
  e instanceof AuthenticationError ||
  (e instanceof UnsuccessfulRequestError &&
    AUTH_ERROR_STATUSES.includes(e.status));

// Network failures, timeouts and unreadable replies, and HTTP errors that a
// retry may fix.
export const isTransientError = (e: unknown): boolean =>
  e instanceof UnsuccessfulRequestError
    ? e.status === 408 || e.status === 429 || e.status >= 500
    : e instanceof ICloudRequestError;

export type AuthState = 'authenticated' | 'signedOut' | 'unknown';

type ServiceName = 'premiummailsettings';

export type Webservice = {
  url: string;
  status: string;
};

export type Webservices = Record<ServiceName, Webservice>;

export type ICloudClientContext = {
  clientId?: string;
  dsid?: string;
};

export const DEFAULT_SETUP_URL = 'https://setup.icloud.com/setup/ws/1';
export const CN_SETUP_URL = 'https://setup.icloud.com.cn/setup/ws/1';

// These values are part of the current Hide My Email web-client contract.
// Keep them in one place so an iCloud web-client update only requires a
// single change.
export const CLIENT_BUILD_NUMBER = '2628Build19';
export const CLIENT_MASTERING_NUMBER = '2628Build19';

const REQUEST_TIMEOUT_MS = 20000;

type SetupUrl = typeof DEFAULT_SETUP_URL | typeof CN_SETUP_URL;

type SetupValidationResponse = {
  webservices?: Webservices;
  dsInfo?: {
    dsid?: string | number;
  };
  dsid?: string | number;
  success?: boolean;
  error?: {
    errorMessage?: string;
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isSetupUrl = (value: unknown): value is SetupUrl =>
  value === DEFAULT_SETUP_URL || value === CN_SETUP_URL;

const isTrustedWebserviceUrl = (url: string): boolean => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && /\.icloud\.com(\.cn)?$/.test(hostname);
  } catch {
    return false;
  }
};

class ICloudClient {
  public readonly setupUrl: SetupUrl;
  public readonly clientId: string;
  public dsid?: string;
  public webservices?: Webservices;

  private pendingValidation?: Promise<void>;

  constructor(
    setupUrl: SetupUrl,
    webservices?: Webservices,
    clientIdOrContext: string | ICloudClientContext = uuidv4(),
    dsid?: string
  ) {
    const context =
      typeof clientIdOrContext === 'string'
        ? { clientId: clientIdOrContext, dsid }
        : clientIdOrContext;

    this.clientId =
      typeof context.clientId === 'string' && context.clientId !== ''
        ? context.clientId
        : uuidv4();

    if (isSetupUrl(setupUrl)) {
      this.setupUrl = setupUrl;
      this.webservices = webservices;
      this.dsid = typeof context.dsid === 'string' ? context.dsid : undefined;
    } else {
      // State restored from storage may be corrupt. Fall back to Apple's
      // default setup service and drop the account context that came with
      // it, so the next request revalidates instead of reusing it.
      this.setupUrl = DEFAULT_SETUP_URL;
    }
  }

  public context(): ICloudClientContext & { clientId: string } {
    return {
      clientId: this.clientId,
      ...(this.dsid === undefined ? {} : { dsid: this.dsid }),
    };
  }

  public async request(
    method: 'GET' | 'POST',
    url: string,
    options: {
      headers?: Record<string, string>;
      data?: Record<string, unknown>;
    } = {}
  ): Promise<unknown> {
    const { headers = {}, data = undefined } = options;
    const requestHeaders = {
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    };

    // iCloud rejects requests without the headers these rules set.
    await ensureHeaderRules();

    const controller = new AbortController();
    setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const { signal } = controller;

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: requestHeaders,
        body: data !== undefined ? JSON.stringify(data) : undefined,
        credentials: 'include',
        signal,
      });
    } catch {
      throw signal.aborted
        ? new RequestTimeoutError('iCloud did not respond in time')
        : new ICloudRequestError('Could not connect to iCloud');
    }

    if (!response.ok) {
      throw new UnsuccessfulRequestError(response.status);
    }

    // Rejects non-JSON replies, such as captive portal pages.
    const body: unknown = await response.json().catch(() => undefined);
    if (!isRecord(body)) {
      throw signal.aborted
        ? new RequestTimeoutError('iCloud did not respond in time')
        : new ICloudRequestError('iCloud returned an unexpected response');
    }

    return body;
  }

  public webserviceUrl(serviceName: ServiceName): string {
    const url = this.webservices?.[serviceName]?.url;
    if (url === undefined) {
      throw new ICloudError('webservices have not been initialised');
    }
    if (!isTrustedWebserviceUrl(url)) {
      throw new ICloudError(
        'Refusing to contact an untrusted iCloud service address'
      );
    }
    return url;
  }

  /**
   * Validates the session. Only an explicit rejection by iCloud counts as
   * signed out; network failures, timeouts, server errors and unexpected
   * responses (such as captive portals) leave the state unknown.
   */
  public async getAuthState(): Promise<AuthState> {
    try {
      await this.validateToken();
      return 'authenticated';
    } catch (e) {
      if (isAuthError(e)) {
        return 'signedOut';
      }
      if (!isTransientError(e)) {
        console.debug('Could not determine the iCloud session state', e);
      }
      return 'unknown';
    }
  }

  public async validateToken(): Promise<void> {
    const response = (await this.request(
      'POST',
      `${this.setupUrl}/validate`
    )) as SetupValidationResponse;

    if (response.success === false) {
      throw new AuthenticationError(
        response.error?.errorMessage || 'iCloud authentication failed'
      );
    }

    if (isRecord(response.webservices)) {
      this.webservices = response.webservices;
    }

    const discoveredDsid = response.dsInfo?.dsid ?? response.dsid;
    if (
      typeof discoveredDsid === 'string' ||
      typeof discoveredDsid === 'number'
    ) {
      this.dsid = String(discoveredDsid);
    }
  }

  /**
   * Refreshes the setup session when a client was restored from older
   * extension storage and is missing the account context required by HME.
   * Concurrent callers share a single in-flight validation.
   */
  public async ensureHmeContext(): Promise<void> {
    if (this.webservices === undefined || this.dsid === undefined) {
      if (this.pendingValidation === undefined) {
        this.pendingValidation = this.validateToken().finally(() => {
          this.pendingValidation = undefined;
        });
      }
      await this.pendingValidation;
    }
  }

  public async hmeUrl(version: 'v1' | 'v2', path: string): Promise<string> {
    await this.ensureHmeContext();

    const serviceUrl = this.webserviceUrl('premiummailsettings').replace(
      /\/+$/,
      ''
    );
    const { dsid } = this;
    if (dsid === undefined) {
      throw new ICloudError('iCloud account context has not been initialised');
    }
    const endpoint = path.replace(/^\/+/, '');
    const url = new URL(`${serviceUrl}/${version}/${endpoint}`);

    url.searchParams.set('clientBuildNumber', CLIENT_BUILD_NUMBER);
    url.searchParams.set('clientMasteringNumber', CLIENT_MASTERING_NUMBER);
    url.searchParams.set('clientId', this.clientId);
    url.searchParams.set('dsid', dsid);

    return url.toString();
  }

  public async signOut(
    options: { trust: boolean } = { trust: false }
  ): Promise<void> {
    const { trust } = options;
    await this.request('POST', `${this.setupUrl}/logout`, {
      data: {
        trustBrowsers: trust,
        allBrowsers: trust,
      },
    }).catch(console.debug);
  }
}

/**
 * Looks for a signed-in iCloud session when no client state is stored. Apple's
 * default and China setup services are checked in parallel, so a slow network
 * costs one timeout, and a session on the default service takes precedence.
 * The state is 'unknown' when no session was found but a service could not be
 * reached.
 */
export const detectAuthenticatedClient = async (): Promise<{
  authState: AuthState;
  client?: ICloudClient;
}> => {
  const clients = ([DEFAULT_SETUP_URL, CN_SETUP_URL] as const).map(
    (setupUrl) => new ICloudClient(setupUrl)
  );
  const states = await Promise.all(
    clients.map((client) => client.getAuthState())
  );

  const index = states.indexOf('authenticated');
  if (index !== -1) {
    return { authState: 'authenticated', client: clients[index] };
  }
  return { authState: states.includes('unknown') ? 'unknown' : 'signedOut' };
};

export type HmeEmail = {
  origin: 'ON_DEMAND' | 'SAFARI';
  anonymousId: string;
  domain: string;
  forwardToEmail: string;
  hme: string;
  isActive: boolean;
  label: string;
  note: string;
  createTimestamp: number;
  recipientMailId: string;
};

type RawHmeEmail = Omit<HmeEmail, 'forwardToEmail'> & {
  forwardToEmail?: string;
};

export type ListHmeResult = {
  hmeEmails: HmeEmail[];
  selectedForwardTo: string;
  forwardToEmails: string[];
};

type RawListHmeResult = Omit<ListHmeResult, 'hmeEmails'> & {
  hmeEmails: RawHmeEmail[];
};

type PremiumMailSettingsResponse<T = unknown> = {
  success: boolean;
  result?: T;
  error?: {
    errorMessage?: string;
  };
};

const responseError = (
  response: PremiumMailSettingsResponse,
  fallback: string
): string => response.error?.errorMessage || fallback;

const normaliseHmeEmail = (
  hmeEmail: RawHmeEmail,
  selectedForwardTo?: string
): HmeEmail => ({
  ...hmeEmail,
  forwardToEmail: hmeEmail.forwardToEmail ?? selectedForwardTo ?? '',
});

// The note saved with an address when no note is given.
export const DEFAULT_HME_NOTE = 'Generated with Apple Hide My Email extension';

export class PremiumMailSettings {
  constructor(readonly client: ICloudClient) {}

  async listHme(): Promise<ListHmeResult> {
    const response = (await this.client.request(
      'GET',
      await this.client.hmeUrl('v2', 'hme/list')
    )) as PremiumMailSettingsResponse<RawListHmeResult>;

    if (!response.success) {
      throw new HmeError(
        responseError(response, 'Failed to list HME addresses')
      );
    }

    const { result } = response;
    if (
      !isRecord(result) ||
      !Array.isArray(result.hmeEmails) ||
      !result.hmeEmails.every(isRecord)
    ) {
      throw new HmeError('iCloud returned an unexpected list of HME addresses');
    }

    return {
      ...result,
      hmeEmails: result.hmeEmails.map((hmeEmail) =>
        normaliseHmeEmail(hmeEmail, result.selectedForwardTo)
      ),
    };
  }

  async generateHme(): Promise<string> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v1', 'hme/generate'),
      { data: { langCode: 'en-us' } }
    )) as PremiumMailSettingsResponse<{ hme?: unknown }>;

    if (!response.success) {
      throw new HmeError(responseError(response, 'Failed to generate HME'));
    }

    const hme = response.result?.hme;
    if (typeof hme !== 'string' || hme.trim() === '') {
      throw new HmeError('iCloud did not return an HME address');
    }

    return hme;
  }

  // Without a note, DEFAULT_HME_NOTE is saved; an empty note saves none.
  async reserveHme(
    hme: string,
    label: string,
    note: string = DEFAULT_HME_NOTE
  ): Promise<HmeEmail> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v1', 'hme/reserve'),
      { data: { hme, label, note } }
    )) as PremiumMailSettingsResponse<{ hme?: RawHmeEmail }>;

    if (!response.success) {
      throw new HmeError(responseError(response, 'Failed to reserve HME'));
    }

    const reserved = response.result?.hme;
    if (!isRecord(reserved)) {
      throw new HmeError('iCloud returned an unexpected reserved HME address');
    }

    return normaliseHmeEmail(reserved);
  }

  async getHme(anonymousId: string): Promise<HmeEmail> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v2', 'hme/get'),
      { data: { anonymousId } }
    )) as PremiumMailSettingsResponse<{ hme?: RawHmeEmail }>;

    if (!response.success) {
      throw new HmeError(responseError(response, 'Failed to get HME address'));
    }

    const hmeEmail = response.result?.hme;
    if (!isRecord(hmeEmail)) {
      throw new HmeError('iCloud returned an unexpected HME address');
    }

    return normaliseHmeEmail(hmeEmail);
  }

  async updateHmeMetadata(
    anonymousId: string,
    label: string,
    note?: string
  ): Promise<void> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v1', 'hme/updateMetaData'),
      { data: { anonymousId, label, note } }
    )) as PremiumMailSettingsResponse;

    if (!response.success) {
      throw new HmeError(
        responseError(response, 'Failed to update HME metadata')
      );
    }
  }

  async deactivateHme(anonymousId: string): Promise<void> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v1', 'hme/deactivate'),
      { data: { anonymousId } }
    )) as PremiumMailSettingsResponse;

    if (!response.success) {
      throw new HmeError(responseError(response, 'Failed to deactivate HME'));
    }
  }

  async reactivateHme(anonymousId: string): Promise<void> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v1', 'hme/reactivate'),
      { data: { anonymousId } }
    )) as PremiumMailSettingsResponse;

    if (!response.success) {
      throw new HmeError(responseError(response, 'Failed to reactivate HME'));
    }
  }

  async deleteHme(anonymousId: string): Promise<void> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v1', 'hme/delete'),
      { data: { anonymousId } }
    )) as PremiumMailSettingsResponse;

    if (!response.success) {
      throw new HmeError(responseError(response, 'Failed to delete HME'));
    }
  }

  async updateForwardToHme(forwardToEmail: string): Promise<void> {
    const response = (await this.client.request(
      'POST',
      await this.client.hmeUrl('v1', 'hme/updateForwardTo'),
      { data: { forwardToEmail } }
    )) as PremiumMailSettingsResponse;

    if (!response.success) {
      throw new HmeError(
        responseError(response, 'Failed to update the Forward To email.')
      );
    }
  }
}

export default ICloudClient;
