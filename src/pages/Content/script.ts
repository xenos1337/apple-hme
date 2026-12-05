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
const SPINNER_INSET_PX = 8;
const SPINNER_TIMEOUT_MS = 60 * 1000;
// Each iCloud request may take up to 20 seconds, so an address can arrive
// after the spinner is gone. Requests are forgotten after this long.
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;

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

// Elements of same-origin frames belong to the window of their frame, so they
// are checked and filled through that window's interfaces.
const windowOf = (element: Element): Window & typeof globalThis =>
  element.ownerDocument.defaultView ?? window;

// The document of a frame element, or null when it is not a frame or its
// document is cross-origin and therefore inaccessible.
const getFrameDocument = (element: Element): Document | null => {
  const view = windowOf(element);
  return element instanceof view.HTMLIFrameElement ||
    element instanceof view.HTMLFrameElement
    ? element.contentDocument
    : null;
};

// The focused element, including one inside open shadow roots and, with
// `includeFrames`, inside same-origin frames. For a focused cross-origin
// frame, the frame element itself is returned.
const getFocusedElement = (includeFrames = false): Element | null => {
  let element = document.activeElement;
  while (element !== null) {
    const next =
      element.shadowRoot?.activeElement ??
      (includeFrames ? getFrameDocument(element)?.activeElement : null);
    if (!next) {
      break;
    }
    element = next;
  }
  return element;
};

const isInput = (element: Element): element is HTMLInputElement =>
  element instanceof windowOf(element).HTMLInputElement;

const isEditable = (element: Element): boolean => {
  const view = windowOf(element);
  return (
    element instanceof view.HTMLInputElement ||
    element instanceof view.HTMLTextAreaElement ||
    element instanceof view.HTMLSelectElement ||
    (element instanceof view.HTMLElement && element.isContentEditable)
  );
};

const isFillable = (element: HTMLInputElement): boolean =>
  FILLABLE_INPUT_TYPES.includes(element.type) &&
  !element.readOnly &&
  !element.matches(':disabled');

const fitsInto = (element: HTMLInputElement, text: string): boolean =>
  element.maxLength <= 0 || text.length <= element.maxLength;

// Returns the element if it can take an address, or why it cannot.
const checkTarget = (
  element: Element | null | undefined
): HTMLInputElement | AutofillFailureReason => {
  if (element && isInput(element) && isFillable(element)) {
    return element;
  }
  return element && isEditable(element) ? 'unsupported-field' : 'no-target';
};

const prefersReducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Shows a spinner at the inline end of the target and returns a function that
// removes it. The spinner lives in a closed shadow root and carries no
// extension-specific markup.
const showSpinner = (target: HTMLInputElement): (() => void) => {
  const root = document.documentElement;
  if (!(root instanceof HTMLElement)) {
    return () => undefined;
  }

  const targetStyle = getComputedStyle(target);
  const isRtl = targetStyle.direction === 'rtl';

  const host = document.createElement('div');
  const hostStyle: [string, string][] = [
    ['all', 'initial'],
    ['position', 'fixed'],
    ['display', 'block'],
    ['width', `${SPINNER_SIZE_PX}px`],
    ['height', `${SPINNER_SIZE_PX}px`],
    ['margin', '0'],
    ['padding', '0'],
    ['border', '0'],
    ['pointer-events', 'none'],
    ['z-index', '2147483647'],
  ];
  hostStyle.forEach(([property, value]) =>
    host.style.setProperty(property, value, 'important')
  );

  const spinner = document.createElement('div');
  spinner.setAttribute('role', 'status');
  spinner.setAttribute('aria-label', 'Loading');
  Object.assign(spinner.style, {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    border: '2px solid rgba(128, 128, 128, 0.35)',
    borderTopColor: targetStyle.color,
    borderRadius: '50%',
  });
  host.attachShadow({ mode: 'closed' }).appendChild(spinner);
  root.appendChild(host);

  const animation = prefersReducedMotion()
    ? undefined
    : spinner.animate(
        [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
        { duration: 700, iterations: Infinity }
      );

  let frame: number | undefined;

  const updatePosition = () => {
    frame = undefined;
    if (!target.isConnected) {
      remove();
      return;
    }

    const rect = target.getBoundingClientRect();
    const left = isRtl
      ? rect.left + SPINNER_INSET_PX
      : rect.right - SPINNER_SIZE_PX - SPINNER_INSET_PX;
    const top = rect.top + (rect.height - SPINNER_SIZE_PX) / 2;
    host.style.setProperty('left', `${left}px`, 'important');
    host.style.setProperty('top', `${top}px`, 'important');
  };

  const scheduleUpdate = () => {
    if (frame === undefined) {
      frame = window.requestAnimationFrame(updatePosition);
    }
  };

  const remove = () => {
    window.removeEventListener('scroll', scheduleUpdate, true);
    window.removeEventListener('resize', scheduleUpdate);
    if (frame !== undefined) {
      window.cancelAnimationFrame(frame);
      frame = undefined;
    }
    window.clearTimeout(timeout);
    animation?.cancel();
    host.remove();
  };

  window.addEventListener('scroll', scheduleUpdate, true);
  window.addEventListener('resize', scheduleUpdate);
  const timeout = window.setTimeout(remove, SPINNER_TIMEOUT_MS);
  updatePosition();

  return remove;
};

const fill = (target: HTMLInputElement, text: string): void => {
  // The native setter keeps frameworks such as React aware of the change.
  const setValue = Object.getOwnPropertyDescriptor(
    windowOf(target).HTMLInputElement.prototype,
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

  // The length limit lets the background skip addresses that do not fit.
  return target.maxLength > 0
    ? { ok: true, maxLength: target.maxLength }
    : { ok: true };
};

const completeRequest = (requestId: string, text: string): AutofillResponse => {
  const target = takeRequest(requestId)?.target;
  if (!target?.isConnected) {
    return noTarget('target-lost');
  }
  if (!isFillable(target) || !fitsInto(target, text)) {
    return noTarget('unsupported-field');
  }

  // Only focus the field when nothing else is focused, so that focus is never
  // taken away from a field the user has moved on to in the meantime.
  const focused = getFocusedElement();
  if (
    focused === null ||
    focused === document.body ||
    focused === document.documentElement
  ) {
    target.focus();
  }

  fill(target, text);
  return { ok: true };
};

// The popup can only inject into the top frame, which reaches fields in
// same-origin frames but not in cross-origin ones.
const fillFocusedElement = (text: string): AutofillResponse => {
  const target = checkTarget(getFocusedElement(true));
  if (typeof target === 'string') {
    return noTarget(target);
  }
  if (!fitsInto(target, text)) {
    return noTarget('unsupported-field');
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
  // the page. A press of any mouse button forgets it, so a right-click that
  // the page never sees does not reuse an earlier one.
  window.addEventListener(
    'mousedown',
    (event) => {
      if (event.isTrusted) {
        contextMenuTarget = undefined;
      }
    },
    true
  );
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
