import browser from 'webextension-polyfill';

export enum MessageType {
  // Keep the numeric value stable for already-injected content scripts.
  Autofill = 0,
}

export type Message<T> = {
  type: MessageType;
  data: T;
};

// Errors are signalled without any text so that no error details ever reach
// the page; the background informs the user through a notification instead.
//
// Context-menu requests carry a `requestId`. The loading message picks the
// field once, and the later address or error message with the same
// `requestId` only affects that field. An address without a `requestId`, as
// sent by the popup, fills the field that is focused at that moment.
export type AutofillData =
  | { loading: true; requestId: string; data?: never; error?: never }
  | { data: string; requestId?: string; loading?: false; error?: never }
  | { error: true; requestId: string; loading?: false; data?: never };

export type AutofillFailureReason =
  // No field is focused or was right-clicked.
  | 'no-target'
  // The field is not an enabled, editable text, email or search field that
  // can hold the address.
  | 'unsupported-field'
  // The field picked by the loading message is gone or no longer known.
  | 'target-lost'
  // The page could not be reached, for example because it navigated away or
  // does not allow extensions to run.
  | 'unreachable';

// The reply of the content script to an autofill message. The reply to a
// loading message carries the maximum length of the picked field, if it has
// one, so that an address that would not fit is never reserved.
export type AutofillResponse =
  | { ok: true; maxLength?: number }
  | { ok: false; reason: AutofillFailureReason };

// The document the content script was injected into. Where the browser
// reports a `documentId`, messages never reach a document that replaced it.
export type ContentScriptTarget = {
  tabId: number;
  frameId: number;
  documentId?: string;
};

type SendMessageToTabOptions = {
  frameId?: number;
};

const UNREACHABLE: AutofillResponse = { ok: false, reason: 'unreachable' };

const isAutofillResponse = (value: unknown): value is AutofillResponse => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const { ok, reason, maxLength } = value as Record<string, unknown>;
  if (ok === true) {
    return (
      maxLength === undefined ||
      (typeof maxLength === 'number' && Number.isInteger(maxLength))
    );
  }
  return ok === false && typeof reason === 'string';
};

// The extension's own pages cannot be scripted, not even with activeTab.
export const isExtensionPageUrl = (url: string | undefined): boolean =>
  url !== undefined && url.startsWith(browser.runtime.getURL(''));

// Injects the content script into the given frame, the top frame by default.
// Resolves to undefined when the page does not allow the injection.
const injectContentScript = async (
  tabId: number,
  frameId?: number
): Promise<ContentScriptTarget | undefined> => {
  try {
    const [result] = await browser.scripting.executeScript({
      target: {
        tabId,
        ...(frameId === undefined ? {} : { frameIds: [frameId] }),
      },
      files: ['contentScript.bundle.js'],
    });
    if (result === undefined) {
      return undefined;
    }

    // Chrome 106+ reports the document; older Chrome and Firefox versions do
    // not, in which case messages are addressed by frame.
    const { documentId } = result as { documentId?: unknown };
    return {
      tabId,
      frameId: frameId ?? 0,
      ...(typeof documentId === 'string' ? { documentId } : {}),
    };
  } catch (e) {
    console.debug('Failed to inject the content script', e);
    return undefined;
  }
};

// Returns the content script of the given frame, the top frame by default,
// injecting it into web pages. Extension pages are messaged directly instead:
// the user guide runs the content script itself, and other extension pages
// do not reply. `documentUrl` is the URL of the frame, if known.
export const getContentScript = async (
  tabId: number,
  frameId?: number,
  documentUrl?: string
): Promise<ContentScriptTarget | undefined> =>
  isExtensionPageUrl(documentUrl)
    ? { tabId, frameId: frameId ?? 0 }
    : injectContentScript(tabId, frameId);

// Sends a message to an already injected content script without injecting it
// again, so that a page navigated to in the meantime never receives it.
export const sendMessageToContentScript = async (
  target: ContentScriptTarget,
  type: MessageType,
  data: AutofillData
): Promise<AutofillResponse> => {
  try {
    const response = await browser.tabs.sendMessage(
      target.tabId,
      {
        type,
        data,
      },
      target.documentId === undefined
        ? { frameId: target.frameId }
        : { documentId: target.documentId }
    );
    return isAutofillResponse(response) ? response : UNREACHABLE;
  } catch (e) {
    console.debug('Failed to message the content script', e);
    return UNREACHABLE;
  }
};

// Sends a message to the content script of the given tab, the active one by
// default, injecting it first where needed. Never rejects; delivery problems
// are reported as `{ ok: false, reason: 'unreachable' }`.
export const sendMessageToTab = async (
  type: MessageType,
  data: AutofillData,
  tab?: browser.Tabs.Tab,
  options: SendMessageToTabOptions = {}
): Promise<AutofillResponse> => {
  if (tab === undefined) {
    [tab] = await browser.tabs
      .query({
        active: true,
        lastFocusedWindow: true,
      })
      .catch(() => []);
  }

  if (tab?.id === undefined) {
    return UNREACHABLE;
  }

  // The URL of the tab is the URL of its top frame only.
  const target = await getContentScript(
    tab.id,
    options.frameId,
    options.frameId ? undefined : tab.url
  );
  if (target === undefined) {
    return UNREACHABLE;
  }

  return sendMessageToContentScript(target, type, data);
};
