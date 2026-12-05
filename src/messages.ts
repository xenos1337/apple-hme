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
export type AutofillData =
  | { loading: true; data?: never; error?: never }
  | { data: string; loading?: false; error?: never }
  | { error: true; loading?: false; data?: never };

type SendMessageToTabOptions = {
  frameId?: number;
};

const injectContentScript = async (
  tabId: number,
  frameId?: number
): Promise<void> => {
  await browser.scripting.executeScript({
    target: {
      tabId,
      ...(frameId === undefined ? {} : { frameIds: [frameId] }),
    },
    files: ['contentScript.bundle.js'],
  });
};

export const sendMessageToTab = async (
  type: MessageType,
  data: unknown,
  tab?: browser.Tabs.Tab,
  options: SendMessageToTabOptions = {}
): Promise<void> => {
  if (tab === undefined) {
    [tab] = await browser.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
  }

  if (tab?.id !== undefined) {
    await injectContentScript(tab.id, options.frameId);
    await browser.tabs.sendMessage(
      tab.id,
      {
        type,
        data,
      },
      options.frameId === undefined ? {} : { frameId: options.frameId }
    );
  }
};
