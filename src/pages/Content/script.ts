import browser from 'webextension-polyfill';
import {
  AutofillData,
  AutofillFailureReason,
  AutofillResponse,
  Message,
  MessageType,
} from '../../messages';

const CONTENT_SCRIPT_VERSION_KEY = '__appleHideMyEmailContentScriptVersion';

const FILLABLE_INPUT_TYPES = ['email', 'text', 'search'];

const SPINNER_SIZE_PX = 14;
const REQUEST_TIMEOUT_MS = 60 * 1000;

type ContentScriptGlobal = typeof globalThis & {
  [CONTENT_SCRIPT_VERSION_KEY]?: string;
};

type AutofillRequest = {
  target: HTMLInputElement;
  removeSpinner: () => void;
  timeout: number;
};

// Fields picked by context-menu requests, by request ID. Only kept in memory,
// and dropped once the request completes, fails or times out.
const autofillRequests = new Map<string, AutofillRequest>();

// The element the user last right-clicked. Only kept in memory, and consumed
// by the next context-menu request.
let contextMenuTarget: Element | undefined;

const noTarget = (reason: AutofillFailureReason): AutofillResponse => ({
  ok: false,
  reason,
});

// The focused element, including one inside open shadow roots.
const getFocusedElement = (): Element | null => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) {
    element = element.shadowRoot.activeElement;
  }
  return element;
};

const isEditable = (element: Element): boolean =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLTextAreaElement ||
  element instanceof HTMLSelectElement ||
  (element instanceof HTMLElement && element.isContentEditable);

const isFillable = (element: HTMLInputElement): boolean =>
  FILLABLE_INPUT_TYPES.includes(element.type) &&
  !element.readOnly &&
  !element.matches(':disabled');

// Returns the element if it can take an address, or why it cannot.
const checkTarget = (
  element: Element | null | undefined
): HTMLInputElement | AutofillFailureReason => {
  if (element instanceof HTMLInputElement && isFillable(element)) {
    return element;
  }
  return element && isEditable(element) ? 'unsupported-field' : 'no-target';
};

// Shows a spinner at the right edge of the target and returns a function that
// removes it.
const showSpinner = (target: HTMLInputElement): (() => void) => {
  const spinner = document.createElement('span');
  spinner.setAttribute('role', 'status');
  spinner.setAttribute('aria-label', 'Loading');
  Object.assign(spinner.style, {
    position: 'fixed',
    display: 'block',
    width: `${SPINNER_SIZE_PX}px`,
    height: `${SPINNER_SIZE_PX}px`,
    boxSizing: 'border-box',
    border: '2px solid rgba(128, 128, 128, 0.35)',
    borderTopColor: getComputedStyle(target).color,
    borderRadius: '50%',
    pointerEvents: 'none',
    zIndex: '2147483647',
  });

  const updatePosition = () => {
    const rect = target.getBoundingClientRect();
    spinner.style.left = `${rect.right - SPINNER_SIZE_PX - 8}px`;
    spinner.style.top = `${rect.top + (rect.height - SPINNER_SIZE_PX) / 2}px`;
  };

  updatePosition();
  document.documentElement.appendChild(spinner);
  spinner.animate(
    [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
    { duration: 700, iterations: Infinity }
  );
  window.addEventListener('scroll', updatePosition, true);
  window.addEventListener('resize', updatePosition);

  return () => {
    window.removeEventListener('scroll', updatePosition, true);
    window.removeEventListener('resize', updatePosition);
    spinner.remove();
  };
};

const fill = (target: HTMLInputElement, text: string): void => {
  // The native setter keeps frameworks such as React aware of the change.
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )?.set;
  if (setValue) {
    setValue.call(target, text);
  } else {
    target.value = text;
  }

  target.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      composed: true,
      inputType: 'insertReplacementText',
      data: text,
    })
  );
  target.dispatchEvent(new Event('change', { bubbles: true }));

  // Copy the generated address to the clipboard for convenience.
  navigator.clipboard.writeText(text).catch(console.error);
};

const takeRequest = (requestId: string): AutofillRequest | undefined => {
  const request = autofillRequests.get(requestId);
  if (request !== undefined) {
    autofillRequests.delete(requestId);
    window.clearTimeout(request.timeout);
    request.removeSpinner();
  }
  return request;
};

// Picks the field for a context-menu request: the right-clicked element or,
// when the content script was injected after the right-click, the focused one.
const startRequest = (requestId: string): AutofillResponse => {
  const element = contextMenuTarget?.isConnected
    ? contextMenuTarget
    : getFocusedElement();
  contextMenuTarget = undefined;

  const target = checkTarget(element);
  if (typeof target === 'string') {
    return noTarget(target);
  }

  takeRequest(requestId);
  autofillRequests.set(requestId, {
    target,
    removeSpinner: showSpinner(target),
    timeout: window.setTimeout(
      () => takeRequest(requestId),
      REQUEST_TIMEOUT_MS
    ),
  });
  return { ok: true };
};

const completeRequest = (requestId: string, text: string): AutofillResponse => {
  const target = takeRequest(requestId)?.target;
  if (!target?.isConnected) {
    return noTarget('target-lost');
  }
  if (!isFillable(target)) {
    return noTarget('unsupported-field');
  }

  fill(target, text);
  return { ok: true };
};

// The popup only injects into the top frame, so it fills the field focused
// there.
const fillFocusedElement = (text: string): AutofillResponse => {
  const target = checkTarget(getFocusedElement());
  if (typeof target === 'string') {
    return noTarget(target);
  }

  fill(target, text);
  return { ok: true };
};

const handleAutofill = (autofillData: AutofillData): AutofillResponse => {
  if (autofillData.loading) {
    return startRequest(autofillData.requestId);
  }

  // Leave the input untouched on failure; the background notifies the user.
  if (autofillData.error) {
    takeRequest(autofillData.requestId);
    return { ok: true };
  }

  return autofillData.requestId === undefined
    ? fillFocusedElement(autofillData.data)
    : completeRequest(autofillData.requestId, autofillData.data);
};

export default async function main(): Promise<void> {
  const contentScriptGlobal = globalThis as ContentScriptGlobal;
  const extensionVersion = browser.runtime.getManifest().version;
  if (contentScriptGlobal[CONTENT_SCRIPT_VERSION_KEY] === extensionVersion) {
    return;
  }
  contentScriptGlobal[CONTENT_SCRIPT_VERSION_KEY] = extensionVersion;

  // Remember the element the user right-clicks, ignoring events made up by
  // the page.
  window.addEventListener(
    'contextmenu',
    (event) => {
      if (!event.isTrusted) {
        return;
      }
      const [target] = event.composedPath();
      contextMenuTarget = target instanceof Element ? target : undefined;
    },
    true
  );

  browser.runtime.onMessage.addListener((uncastedMessage: unknown) => {
    const message = uncastedMessage as Message<unknown>;

    switch (message.type) {
      case MessageType.Autofill:
        // The returned promise becomes the reply to the sender.
        return new Promise<AutofillResponse>((resolve) =>
          resolve(handleAutofill(message.data as AutofillData))
        );
      default:
        return undefined;
    }
  });
}
