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

// The reply of the content script to an autofill message.
export type AutofillResponse =
  | { ok: true }
  | { ok: false; reason: AutofillFailureReason };

// The frame the content script was injected into.
export type ContentScriptTarget = {
  tabId: number;
  frameId: number;
};

const UNREACHABLE: AutofillResponse = { ok: false, reason: 'unreachable' };

// The extension's own pages cannot be scripted, not even with activeTab.
export const isExtensionPageUrl = (url: string | undefined): boolean =>
  url !== undefined && url.startsWith(browser.runtime.getURL(''));

// Returns the content script of the given frame, injecting it into web pages.
// Extension pages are messaged directly instead: the user guide runs the
// content script itself, and other extension pages do not reply.
// `documentUrl` is the URL of the frame, if known. Resolves to undefined when
// the page does not allow the injection.
export const getContentScript = async (
  tabId: number,
  frameId: number,
  documentUrl?: string
): Promise<ContentScriptTarget | undefined> => {
  if (isExtensionPageUrl(documentUrl)) {
    return { tabId, frameId };
  }

  try {
    const [result] = await browser.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      files: ['contentScript.bundle.js'],
    });
    return result === undefined ? undefined : { tabId, frameId };
  } catch (e) {
    console.debug('Failed to inject the content script', e);
    return undefined;
  }
};

// Sends a message to an already injected content script without injecting it
// again, so that a page navigated to in the meantime never receives it.
export const sendMessageToContentScript = async (
  { tabId, frameId }: ContentScriptTarget,
  type: MessageType,
  data: AutofillData
): Promise<AutofillResponse> => {
  try {
    const response = await browser.tabs.sendMessage(
      tabId,
      { type, data },
      { frameId }
    );
    return (response as AutofillResponse | undefined) ?? UNREACHABLE;
  } catch (e) {
    console.debug('Failed to message the content script', e);
    return UNREACHABLE;
  }
};

// Sends a message to the content script of the active tab's top frame,
// injecting it first where needed. Never rejects; delivery problems are
// reported as `{ ok: false, reason: 'unreachable' }`.
export const sendMessageToTab = async (
  type: MessageType,
  data: AutofillData
): Promise<AutofillResponse> => {
  const [tab] = await browser.tabs
    .query({ active: true, lastFocusedWindow: true })
    .catch(() => []);
  if (tab?.id === undefined) {
    return UNREACHABLE;
  }

  // The URL of the tab is the URL of its top frame.
  const target = await getContentScript(tab.id, 0, tab.url);
  if (target === undefined) {
    return UNREACHABLE;
  }

  return sendMessageToContentScript(target, type, data);
};
