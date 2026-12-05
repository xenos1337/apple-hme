import { faFirefoxBrowser } from '@fortawesome/free-brands-svg-icons';
import {
  faBan,
  faCheck,
  faChevronDown,
  faClipboard,
  faCog,
  faExternalLink,
  faInfoCircle,
  faList,
  faPenToSquare,
  faPlus,
  faQuestionCircle,
  faRefresh,
  faSearch,
  faSignOut,
  faTrashAlt,
  faUnlock,
  IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import React, {
  ButtonHTMLAttributes,
  DetailedHTMLProps,
  ReactElement,
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buttonClassName,
  ErrorMessage,
  FOCUS_RING_CLASS_NAME,
  ICON_BUTTON_CLASS_NAME,
  INSET_FOCUS_RING_CLASS_NAME,
  Link,
  LoadingButton,
  LoadingIndicator,
  TEXT_INPUT_CLASS_NAME,
  ThemeSwitch,
  TitledComponent,
} from '../../commonComponents';
import { toUserMessage } from '../../errorMessages';
import ICloudClient, {
  AuthState,
  DEFAULT_HME_NOTE,
  detectAuthenticatedClient,
  HmeEmail,
  isAuthError,
  ListHmeResult,
  PremiumMailSettings,
} from '../../iCloudClient';
import {
  AutofillFailureReason,
  MessageType,
  sendMessageToTab,
} from '../../messages';
import {
  ClientState,
  DEFAULT_STORE,
  normaliseOptions,
  setBrowserStorageValue,
  Store,
  toClientState,
} from '../../storage';
import './Popup.css';

import Fuse from 'fuse.js';
import isEqual from 'lodash.isequal';
import browser from 'webextension-polyfill';
import { isFirefox } from '../../browserUtils';
import { useBrowserStorageState } from '../../hooks';
import { hasICloudAccess, requestICloudAccess } from '../../permissions';
import {
  CONTEXT_MENU_ITEM_ID,
  ICLOUD_UNREACHABLE_COPY,
  SIGNED_IN_CTA_COPY,
  SIGNED_OUT_CTA_COPY,
} from '../Background/constants';
import { PopupState } from './stateMachine';
import {
  addCachedEmail,
  clearHmeListCache,
  getCachedHmeList,
  markLocalChanges,
  refreshHmeListCache,
  removeCachedEmail,
  setCachedForwardTo,
  updateCachedHmeList,
  updateCachedEmail,
  withLocalChangesSince,
} from '../../hmeCache';

type SignInInstructionsProps = {
  isChecking: boolean;
  isUnreachable: boolean;
  onCheckAgain: () => void;
};

const SignInInstructions = (props: SignInInstructionsProps) => {
  const userguideUrl = browser.runtime.getURL('userguide.html');

  return (
    <TitledComponent
      title="Apple Hide My Email"
      subtitle="Sign in to iCloud"
      hideHeader
    >
      <div className="space-y-4 p-4">
        <div className="space-y-2 text-pretty text-sm leading-5">
          <p>
            To use this extension, sign in to your iCloud account on{' '}
            <Link href="https://icloud.com" className="font-semibold">
              icloud.com
            </Link>
            .
          </p>
          <p>
            Complete the full sign-in process, including{' '}
            <span className="font-semibold">two-factor authentication</span> and{' '}
            <span className="font-semibold">Trust This Browser</span>.
          </p>
        </div>
        <div
          className="flex p-3 text-sm border border-line-light dark:border-line-dark rounded-xl bg-surface-light dark:bg-surface-dark shadow-sm dark:shadow-none"
          role="note"
        >
          <FontAwesomeIcon icon={faInfoCircle} className="mr-2 mt-1" />
          <div>
            <span className="font-semibold">Pro-tip:</span> Tick the{' '}
            <span className="font-semibold">Keep me signed in</span> box.
          </div>
        </div>
        {isFirefox && (
          <div
            className="flex p-3 text-sm border border-line-light dark:border-line-dark rounded-xl bg-surface-light dark:bg-surface-dark shadow-sm dark:shadow-none"
            role="note"
          >
            <FontAwesomeIcon icon={faFirefoxBrowser} className="mr-2 mt-1" />
            <div>
              If using{' '}
              <Link
                href="https://support.mozilla.org/en-US/kb/containers"
                className="font-semibold"
              >
                Firefox Containers
              </Link>
              , sign in to iCloud from a tab outside of a container.
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <a
            href={userguideUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonClassName()}
          >
            <FontAwesomeIcon icon={faQuestionCircle} />
            Help
          </a>
          <a
            href="https://icloud.com"
            target="_blank"
            rel="noreferrer"
            className={buttonClassName()}
          >
            <FontAwesomeIcon icon={faExternalLink} />
            Go to icloud.com
          </a>
        </div>
        <LoadingButton
          type="button"
          loading={props.isChecking}
          onClick={props.onCheckAgain}
        >
          <FontAwesomeIcon icon={faRefresh} />
          Check again
        </LoadingButton>
        {props.isUnreachable && (
          <ErrorMessage>{ICLOUD_UNREACHABLE_COPY}</ErrorMessage>
        )}
      </div>
    </TitledComponent>
  );
};

const useIsMountedRef = () => {
  const isMountedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  return isMountedRef;
};

const ACCESS_DENIED_COPY =
  "Access wasn't allowed. The extension can't reach iCloud without it.";
const ACCESS_REQUEST_FAILED_COPY = "Couldn't ask for access. Please try again.";

// Shown while the extension may not access iCloud, for example after the user
// revoked its access in Firefox or limited its site access in Chromium.
const AccessInstructions = (props: { onGranted: () => void }) => {
  const { onGranted } = props;
  const [isRequesting, setIsRequesting] = useState(false);
  const [error, setError] = useState<string>();
  const isMountedRef = useIsMountedRef();

  const onAllowClick = () => {
    // Browsers only prompt during the click, so this call must come first.
    // When Firefox closes the popup to prompt, the next one finds the access.
    const request = requestICloudAccess();
    setIsRequesting(true);
    setError(undefined);
    request
      .then((granted) => {
        if (!isMountedRef.current) return;
        if (granted) {
          onGranted();
        } else {
          setError(ACCESS_DENIED_COPY);
        }
      })
      .catch((e) => {
        console.debug('Could not request access to iCloud', e);
        if (isMountedRef.current) setError(ACCESS_REQUEST_FAILED_COPY);
      })
      .finally(() => {
        if (isMountedRef.current) setIsRequesting(false);
      });
  };

  return (
    <TitledComponent
      title="Apple Hide My Email"
      subtitle="Allow access to iCloud"
      hideHeader
    >
      <div className="space-y-4 p-4">
        <div className="space-y-2 text-pretty text-sm leading-5">
          <p>
            Allow access to iCloud so the extension can create and manage your
            Hide My Email addresses.
          </p>
          <p className="text-muted-light dark:text-muted-dark">
            This only covers icloud.com and icloud.com.cn.
            {isFirefox &&
              ' If this popup closes, open it again after allowing access.'}
          </p>
        </div>
        <LoadingButton
          type="button"
          loading={isRequesting}
          onClick={onAllowClick}
        >
          <FontAwesomeIcon icon={faUnlock} />
          Allow access
        </LoadingButton>
        {error && <ErrorMessage>{error}</ErrorMessage>}
      </div>
    </TitledComponent>
  );
};

const FEEDBACK_DURATION_MS = 1600;

// Always rendered, so that screen readers announce a message when it appears.
const StatusMessage = (props: {
  message?: string;
  isError?: boolean;
  className?: string;
}) => {
  const toneClassName = props.isError
    ? 'text-red-600 dark:text-red-300'
    : 'text-emerald-700 dark:text-emerald-300';

  return (
    <p
      role="status"
      className={
        props.message
          ? `mb-0 text-xs leading-5 ${toneClassName} ${props.className || ''}`
          : 'sr-only'
      }
    >
      {props.message}
    </p>
  );
};

type AddressActionFeedback =
  | { kind: 'copied' }
  | { kind: 'filled' }
  | { kind: 'error'; message: string };

const COPY_FAILED_COPY = "Couldn't copy the address.";
const AUTOFILL_FAILED_COPY = "Couldn't fill the field.";

const autofillFailureMessage = (reason: AutofillFailureReason): string => {
  switch (reason) {
    case 'no-target':
      return 'Click into an email field on the page first.';
    case 'unsupported-field':
      return "That field can't be filled.";
    case 'unreachable':
      return "Can't fill fields on this page.";
    default:
      return AUTOFILL_FAILED_COPY;
  }
};

const addressActionFeedbackMessage = (
  feedback: AddressActionFeedback | undefined
): string | undefined => {
  switch (feedback?.kind) {
    case 'copied':
      return 'Copied';
    case 'filled':
      return 'Filled';
    case 'error':
      return feedback.message;
    default:
      return undefined;
  }
};

// Copies or autofills an address and reports the outcome. Successes are shown
// briefly; errors stay until the next action.
const useAddressActions = (address: string) => {
  const [feedback, setFeedback] = useState<AddressActionFeedback>();
  const [isAutofilling, setIsAutofilling] = useState(false);
  const isMountedRef = useIsMountedRef();
  const feedbackTimeoutRef = useRef<number>();

  // Feedback belongs to the address it was shown for.
  useEffect(() => {
    setFeedback(undefined);
    return () => window.clearTimeout(feedbackTimeoutRef.current);
  }, [address]);

  const showFeedback = (next: AddressActionFeedback) => {
    if (!isMountedRef.current) return;
    window.clearTimeout(feedbackTimeoutRef.current);
    setFeedback(next);
    if (next.kind !== 'error') {
      feedbackTimeoutRef.current = window.setTimeout(
        () => setFeedback(undefined),
        FEEDBACK_DURATION_MS
      );
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      showFeedback({ kind: 'copied' });
    } catch (e) {
      console.debug('Could not copy the address', e);
      showFeedback({ kind: 'error', message: COPY_FAILED_COPY });
    }
  };

  const autofill = async () => {
    if (isAutofilling) return;
    setIsAutofilling(true);
    try {
      const response = await sendMessageToTab(MessageType.Autofill, {
        data: address,
      });
      showFeedback(
        response.ok
          ? { kind: 'filled' }
          : { kind: 'error', message: autofillFailureMessage(response.reason) }
      );
    } catch (e) {
      console.debug('Could not autofill the address', e);
      showFeedback({ kind: 'error', message: AUTOFILL_FAILED_COPY });
    } finally {
      if (isMountedRef.current) setIsAutofilling(false);
    }
  };

  return { feedback, isAutofilling, copy, autofill };
};

// Asks for confirmation in place of the trigger before a destructive action.
// Cancel, Escape or moving the focus out of the prompt cancels it.
const ConfirmAction = (props: {
  prompt: string;
  confirmLabel: string;
  confirmClassName: string;
  cancelClassName: string;
  className?: string;
  onConfirm: () => void;
  children: (requestConfirmation: () => void) => ReactNode;
}) => {
  const [isConfirming, setIsConfirming] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const focusTargetRef = useRef<'cancel' | 'trigger'>();
  const promptId = useId();

  useEffect(() => {
    const focusTarget = focusTargetRef.current;
    focusTargetRef.current = undefined;
    if (focusTarget === 'cancel') {
      cancelRef.current?.focus();
    } else if (focusTarget === 'trigger') {
      containerRef.current?.querySelector('button')?.focus();
    }
  }, [isConfirming]);

  const requestConfirmation = () => {
    focusTargetRef.current = 'cancel';
    setIsConfirming(true);
  };

  const cancel = () => {
    focusTargetRef.current = 'trigger';
    setIsConfirming(false);
  };

  // The trigger shows the progress of the action, so it takes the focus back.
  const confirm = () => {
    focusTargetRef.current = 'trigger';
    setIsConfirming(false);
    props.onConfirm();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };

  // Keeps the focus inside the prompt when a button is clicked, as browsers
  // that do not focus clicked buttons would otherwise cancel it on blur.
  const keepFocus = (e: React.MouseEvent<HTMLButtonElement>) =>
    e.preventDefault();

  return (
    <div ref={containerRef} className={props.className}>
      {isConfirming ? (
        <div
          role="group"
          aria-labelledby={promptId}
          className="space-y-2"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsConfirming(false);
            }
          }}
        >
          <p
            id={promptId}
            className="mb-0 px-1 text-sm font-semibold text-text-light dark:text-text-dark"
          >
            {props.prompt}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={props.confirmClassName}
              onClick={confirm}
              onKeyDown={onKeyDown}
              onMouseDown={keepFocus}
            >
              {props.confirmLabel}
            </button>
            <button
              ref={cancelRef}
              type="button"
              className={props.cancelClassName}
              onClick={cancel}
              onKeyDown={onKeyDown}
              onMouseDown={keepFocus}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        props.children(requestConfirmation)
      )}
    </div>
  );
};

const ReservationResult = (props: { hme: HmeEmail }) => {
  const { feedback, isAutofilling, copy, autofill } = useAddressActions(
    props.hme.hme
  );
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const addressId = useId();

  // The card may be below the fold of the popup. Moving the focus to it also
  // announces it to screen readers.
  useEffect(() => {
    cardRef.current?.scrollIntoView({ block: 'nearest' });
    cardRef.current?.focus({ preventScroll: true });
  }, []);

  const btnClassName = buttonClassName();

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      className="space-y-3 rounded-xl bg-emerald-50 p-3 text-sm shadow-[0_0_0_1px_rgba(5,150,105,0.16),0_1px_2px_-1px_rgba(0,0,0,0.06)] focus:outline-none dark:bg-emerald-900/20 dark:shadow-[0_0_0_1px_rgba(255,255,255,0.08)]"
      role="group"
      aria-labelledby={titleId}
      aria-describedby={addressId}
    >
      <div className="flex items-start gap-2.5">
        <span
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300"
          aria-hidden="true"
        >
          <FontAwesomeIcon icon={faCheck} className="text-xs" />
        </span>
        <div className="min-w-0">
          <p
            id={titleId}
            className="font-semibold leading-5 text-emerald-900 dark:text-emerald-100"
          >
            Email reserved
          </p>
          <p
            id={addressId}
            className="break-all leading-5 text-emerald-700 dark:text-emerald-300"
          >
            {props.hme.hme}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={btnClassName} onClick={copy}>
          <FontAwesomeIcon icon={faClipboard} />
          Copy
        </button>
        <button
          type="button"
          className={btnClassName}
          onClick={autofill}
          aria-disabled={isAutofilling || undefined}
          aria-busy={isAutofilling || undefined}
        >
          <FontAwesomeIcon icon={faPenToSquare} />
          Autofill
        </button>
      </div>
      <StatusMessage
        message={addressActionFeedbackMessage(feedback)}
        isError={feedback?.kind === 'error'}
      />
    </div>
  );
};

// A text button for secondary actions such as Retry. While busy, it stays
// focusable and ignores clicks.
const FooterButton = (
  props: {
    label: string;
    icon: IconDefinition;
    busy?: boolean;
  } & Omit<
    DetailedHTMLProps<
      ButtonHTMLAttributes<HTMLButtonElement>,
      HTMLButtonElement
    >,
    'className' | 'disabled'
  >
) => {
  const { label, icon, busy, onClick, ...buttonProps } = props;

  return (
    <button
      type="button"
      className={`press-scale inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-md px-2 font-semibold text-primary-light hover:text-actionHover-light aria-disabled:cursor-not-allowed aria-disabled:opacity-60 dark:text-blue-400 dark:hover:text-blue-300 ${FOCUS_RING_CLASS_NAME}`}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      {...buttonProps}
      onClick={(e) => {
        if (!busy) onClick?.(e);
      }}
    >
      <FontAwesomeIcon icon={icon} />
      {label}
    </button>
  );
};

async function updateContextMenu(isSignedIn: boolean): Promise<void> {
  // Firefox for Android has no context menus.
  if (!browser.contextMenus) {
    return;
  }

  await browser.contextMenus
    .update(
      CONTEXT_MENU_ITEM_ID,
      isSignedIn
        ? { title: SIGNED_IN_CTA_COPY, enabled: true }
        : { title: SIGNED_OUT_CTA_COPY, enabled: false }
    )
    .catch(console.debug);
}

async function performDeauthSideEffects(): Promise<void> {
  await Promise.all([
    clearHmeListCache().catch(console.debug),
    updateContextMenu(false),
  ]);
}

const SignOutButton = (props: {
  callback: () => void;
  client: ICloudClient;
}) => {
  const [isSigningOut, setIsSigningOut] = useState(false);
  const isSigningOutRef = useRef(false);
  const isMountedRef = useIsMountedRef();

  const signOut = async () => {
    if (isSigningOutRef.current) return;
    isSigningOutRef.current = true;
    setIsSigningOut(true);
    try {
      await props.client.signOut();
      setBrowserStorageValue('clientState', undefined);
      performDeauthSideEffects();
      props.callback();
    } finally {
      isSigningOutRef.current = false;
      if (isMountedRef.current) setIsSigningOut(false);
    }
  };

  return (
    <ConfirmAction
      prompt="Sign out of iCloud in this browser?"
      confirmLabel="Sign out"
      confirmClassName={buttonClassName({ variant: 'danger' })}
      cancelClassName={buttonClassName({ variant: 'neutral' })}
      onConfirm={signOut}
    >
      {(requestConfirmation) => (
        <button
          type="button"
          className="flex min-h-[48px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-red-600 hover:bg-red-50 hover:text-red-700 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-red-600 aria-disabled:cursor-not-allowed aria-disabled:opacity-60 dark:text-red-300 dark:hover:bg-[#3f1015] dark:hover:text-red-200 dark:focus-visible:outline-red-400"
          onClick={() => {
            if (!isSigningOut) requestConfirmation();
          }}
          aria-disabled={isSigningOut || undefined}
          aria-busy={isSigningOut || undefined}
        >
          <FontAwesomeIcon icon={faSignOut} />
          {isSigningOut ? 'Signing out…' : 'Sign out of iCloud'}
        </button>
      )}
    </ConfirmAction>
  );
};

const HmeGenerator = (props: {
  client: ICloudClient;
  onSessionExpired: () => void;
}) => {
  const { onSessionExpired } = props;
  const [hmeEmail, setHmeEmail] = useState<string>();
  const [hmeError, setHmeError] = useState<string>();

  const [reservedHme, setReservedHme] = useState<HmeEmail>();
  const [reserveError, setReserveError] = useState<string>();

  const [isEmailRefreshSubmitting, setIsEmailRefreshSubmitting] =
    useState(false);
  const [isUseSubmitting, setIsUseSubmitting] = useState(false);
  const [tabHost, setTabHost] = useState('');

  const [note, setNote] = useState(DEFAULT_HME_NOTE);
  const [label, setLabel] = useState('');

  const isMountedRef = useIsMountedRef();
  const latestGenerateRequestRef = useRef(0);

  const generateHmeEmail = useCallback(
    async (client: ICloudClient) => {
      // Only the latest request may update the address, so an earlier
      // response cannot replace the address the user is about to reserve.
      const requestId = ++latestGenerateRequestRef.current;
      const isLatestRequest = () =>
        isMountedRef.current && requestId === latestGenerateRequestRef.current;

      setHmeError(undefined);
      setIsEmailRefreshSubmitting(true);
      try {
        const pms = new PremiumMailSettings(client);
        const generatedHme = await pms.generateHme();
        if (isLatestRequest()) setHmeEmail(generatedHme);
      } catch (e) {
        if (!isLatestRequest()) return;
        if (isAuthError(e)) {
          onSessionExpired();
        } else {
          setHmeError(toUserMessage(e));
        }
      } finally {
        if (isLatestRequest()) setIsEmailRefreshSubmitting(false);
      }
    },
    [isMountedRef, onSessionExpired]
  );

  useEffect(() => {
    generateHmeEmail(props.client);
  }, [props.client, generateHmeEmail]);

  useEffect(() => {
    const getTabHost = async () => {
      const [tab] = await browser.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      const tabUrl = tab?.url;
      if (tabUrl !== undefined) {
        const { hostname } = new URL(tabUrl);
        setTabHost(hostname);
        // Keep a label the user has already typed.
        setLabel((currentLabel) => currentLabel || hostname);
      }
    };

    getTabHost().catch(console.error);
  }, []);

  const isRegenerateBusy = isEmailRefreshSubmitting || isUseSubmitting;

  const onEmailRefreshClick = async () => {
    if (isRegenerateBusy) return;
    setReservedHme(undefined);
    setReserveError(undefined);
    await generateHmeEmail(props.client);
  };

  const onUseSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (hmeEmail === undefined || isUseSubmitting) return;

    setReservedHme(undefined);
    setReserveError(undefined);

    const reservationLabel = label.trim() || tabHost;
    if (!reservationLabel) {
      setReserveError('Enter a label.');
      return;
    }

    setIsUseSubmitting(true);
    try {
      const pms = new PremiumMailSettings(props.client);
      // An empty note is saved as no note.
      const reserved = await pms.reserveHme(
        hmeEmail,
        reservationLabel,
        note.trim()
      );
      // The address is reserved even if it cannot be added to the cache.
      updateCachedHmeList(props.client, addCachedEmail(reserved)).catch(
        console.debug
      );
      if (!isMountedRef.current) return;
      setReservedHme(reserved);
      setLabel(tabHost);
      setNote(DEFAULT_HME_NOTE);
    } catch (e) {
      if (!isMountedRef.current) return;
      if (isAuthError(e)) {
        onSessionExpired();
      } else {
        setReserveError(toUserMessage(e));
      }
    } finally {
      if (isMountedRef.current) setIsUseSubmitting(false);
    }
  };

  const isReservationFormDisabled =
    !hmeEmail || isEmailRefreshSubmitting || hmeEmail === reservedHme?.hme;
  // Inputs stay unchanged while the address is being reserved. They are made
  // read-only rather than disabled, so that they keep the keyboard focus.
  const areReservationInputsReadOnly = isUseSubmitting;

  const regenerateLabel = hmeEmail ? 'Regenerate address' : 'Generate address';
  const labelClassName = 'mb-1 block text-sm font-medium';

  return (
    <div className="flex min-h-full w-full items-center justify-center px-3 py-4">
      <div className="w-full max-w-sm">
        <h2 className="sr-only">Create an address</h2>
        <TitledComponent
          title="Apple Hide My Email"
          subtitle={`Create an address for '${tabHost}'`}
          hideHeader
        >
          <div className="text-center space-y-1">
            <div className="flex flex-col items-center gap-2">
              <p
                className="flex min-h-[40px] max-w-full items-center justify-center break-all text-xl font-semibold leading-7 tracking-tight tabular-nums"
                aria-live="polite"
                aria-busy={isEmailRefreshSubmitting}
              >
                {isEmailRefreshSubmitting ? (
                  <LoadingIndicator
                    label="Generating an address"
                    isLive={false}
                  />
                ) : (
                  hmeEmail || (
                    <span className="text-base text-muted-light dark:text-muted-dark">
                      Address unavailable
                    </span>
                  )
                )}
              </p>
              <button
                type="button"
                className={`press-scale inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-zinc-300 bg-control-light px-3 text-sm font-medium text-primary-light shadow-sm hover:bg-zinc-100 hover:text-actionHover-light aria-disabled:cursor-not-allowed aria-disabled:opacity-60 dark:border-zinc-700 dark:bg-control-dark dark:text-blue-400 dark:shadow-none dark:hover:bg-zinc-800 dark:hover:text-blue-300 ${FOCUS_RING_CLASS_NAME}`}
                onClick={onEmailRefreshClick}
                aria-disabled={isRegenerateBusy || undefined}
                aria-busy={isEmailRefreshSubmitting}
              >
                <FontAwesomeIcon icon={faRefresh} aria-hidden="true" />
                {regenerateLabel}
              </button>
            </div>
            {hmeError && <ErrorMessage>{hmeError}</ErrorMessage>}
          </div>
          <div className="space-y-3">
            <form className="space-y-3" onSubmit={onUseSubmit}>
              <div>
                <label htmlFor="label" className={labelClassName}>
                  Label
                </label>
                <input
                  id="label"
                  placeholder={tabHost}
                  required
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className={TEXT_INPUT_CLASS_NAME}
                  disabled={isReservationFormDisabled}
                  readOnly={areReservationInputsReadOnly}
                />
              </div>
              <div>
                <label htmlFor="note" className={labelClassName}>
                  Note
                </label>
                <textarea
                  id="note"
                  rows={1}
                  className={TEXT_INPUT_CLASS_NAME}
                  placeholder="Optional"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={isReservationFormDisabled}
                  readOnly={areReservationInputsReadOnly}
                ></textarea>
              </div>
              <LoadingButton
                loading={isUseSubmitting}
                disabled={isReservationFormDisabled}
              >
                Reserve address
              </LoadingButton>
              {reserveError && <ErrorMessage>{reserveError}</ErrorMessage>}
            </form>
            {reservedHme && (
              <ReservationResult key={reservedHme.hme} hme={reservedHme} />
            )}
          </div>
        </TitledComponent>
      </div>
    </div>
  );
};

type HmeAction = 'activation' | 'deletion';

const HmeDetails = (props: {
  hme: HmeEmail;
  client: ICloudClient;
  pendingAction?: HmeAction;
  onPendingActionChange: (action: HmeAction | undefined) => void;
  activationCallback: (isActive: boolean) => void;
  deletionCallback: () => void;
  onSessionExpired: () => void;
}) => {
  const [error, setError] = useState<string>();

  // Reset the error when another address is shown. Addresses are compared by
  // ID, as a refreshed list passes a new object for the same address.
  useEffect(() => {
    setError(undefined);
  }, [props.hme.anonymousId]);

  const handleError = (e: unknown) => {
    if (isAuthError(e)) {
      props.onSessionExpired();
    } else {
      setError(toUserMessage(e));
    }
  };

  // Only one action runs on an address at a time, so that, for example, a
  // reactivation cannot hide the Delete button while a deletion is running.
  const runAction = async (
    action: HmeAction,
    request: (pms: PremiumMailSettings) => Promise<void>
  ) => {
    if (props.pendingAction !== undefined) return;

    props.onPendingActionChange(action);
    setError(undefined);
    try {
      await request(new PremiumMailSettings(props.client));
    } catch (e) {
      handleError(e);
    } finally {
      props.onPendingActionChange(undefined);
    }
  };

  const onActivationClick = () => {
    const { anonymousId, isActive } = props.hme;
    return runAction('activation', async (pms) => {
      if (isActive) {
        await pms.deactivateHme(anonymousId);
      } else {
        await pms.reactivateHme(anonymousId);
      }
      props.activationCallback(!isActive);
    });
  };

  const onDeletionClick = () => {
    const { anonymousId } = props.hme;
    return runAction('deletion', async (pms) => {
      await pms.deleteHme(anonymousId);
      props.deletionCallback();
    });
  };

  const isActivationPending = props.pendingAction === 'activation';
  const isDeletionPending = props.pendingAction === 'deletion';
  const termClassName = 'font-semibold text-text-light dark:text-text-dark';
  const valueClassName =
    'break-words text-muted-light dark:text-muted-dark tabular-nums';

  // Copy and Autofill are offered in the row above the details.
  return (
    <div className="space-y-3 text-sm">
      <dl className="space-y-2">
        <div>
          <dt className={termClassName}>Email</dt>
          <dd className={`${valueClassName} break-all`}>
            {props.hme.isActive || (
              <FontAwesomeIcon
                title="Deactivated"
                icon={faBan}
                className="text-red-600 dark:text-red-400 mr-1"
              />
            )}
            {props.hme.hme}
          </dd>
        </div>
        <div>
          <dt className={termClassName}>Label</dt>
          <dd className={valueClassName}>{props.hme.label}</dd>
        </div>
        <div>
          <dt className={termClassName}>Forward-to address</dt>
          <dd className={`${valueClassName} break-all`}>
            {props.hme.forwardToEmail}
          </dd>
        </div>
        <div>
          <dt className={termClassName}>Created</dt>
          <dd className={valueClassName}>
            {new Date(props.hme.createTimestamp).toLocaleString()}
          </dd>
        </div>
        {props.hme.note && (
          <div>
            <dt className={termClassName}>Note</dt>
            <dd className={`${valueClassName} whitespace-pre-wrap`}>
              {props.hme.note}
            </dd>
          </div>
        )}
      </dl>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="space-y-2">
        <LoadingButton
          type="button"
          variant={props.hme.isActive ? 'danger' : 'primary'}
          onClick={onActivationClick}
          loading={isActivationPending}
          disabled={isDeletionPending}
        >
          <FontAwesomeIcon icon={props.hme.isActive ? faBan : faRefresh} />
          {props.hme.isActive ? 'Deactivate' : 'Reactivate'}
        </LoadingButton>
        {!props.hme.isActive && (
          <ConfirmAction
            prompt="Delete permanently?"
            confirmLabel="Confirm"
            confirmClassName={buttonClassName({ variant: 'danger' })}
            cancelClassName={buttonClassName({ variant: 'neutral' })}
            onConfirm={onDeletionClick}
          >
            {(requestConfirmation) => (
              <LoadingButton
                type="button"
                variant="danger"
                onClick={requestConfirmation}
                loading={isDeletionPending}
                disabled={isActivationPending}
              >
                <FontAwesomeIcon icon={faTrashAlt} />
                Delete
              </LoadingButton>
            )}
          </ConfirmAction>
        )}
      </div>
    </div>
  );
};

const createHmeSearchIndex = (hmeEmails: HmeEmail[]): Fuse<HmeEmail> =>
  new Fuse(hmeEmails, {
    keys: ['label', 'hme', 'note'],
    threshold: 0.4,
    // Match anywhere in a field, not only near its start.
    ignoreLocation: true,
  });

const HmeListItem = (props: {
  hme: HmeEmail;
  client: ICloudClient;
  isExpanded: boolean;
  onToggleSettings: () => void;
  activationCallback: (isActive: boolean) => void;
  deletionCallback: () => void;
  onSessionExpired: () => void;
}) => {
  const { feedback, isAutofilling, copy, autofill } = useAddressActions(
    props.hme.hme
  );
  const isCopied = feedback?.kind === 'copied';
  // Kept here rather than in the details, so that closing and reopening them
  // while a request runs does not enable the actions again.
  const [pendingAction, setPendingAction] = useState<HmeAction>();
  const detailsId = useId();

  // Cached addresses come from storage, which may hold malformed values.
  const label = String(props.hme.label ?? '');
  // Array.from keeps characters outside the BMP, such as emoji, whole.
  const labelInitial = Array.from(label.trim())[0]?.toUpperCase() || '@';

  return (
    <li
      className={`overflow-hidden rounded-xl border border-line-light dark:border-line-dark bg-surface-light dark:bg-elevated-dark ${
        props.isExpanded
          ? 'shadow-sm dark:shadow-[0_0_0_1px_rgba(96,165,250,0.18)]'
          : ''
      }`}
    >
      <div className="flex min-h-[68px] items-center gap-1 px-3 py-2 transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800">
        {/* The visible label, state and address name the button. */}
        <button
          type="button"
          className={`flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-lg text-left ${FOCUS_RING_CLASS_NAME}`}
          onClick={props.onToggleSettings}
          aria-expanded={props.isExpanded}
          aria-controls={props.isExpanded ? detailsId : undefined}
        >
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${
              props.hme.isActive
                ? 'bg-blue-100 text-blue-700 dark:bg-[#172554] dark:text-blue-300'
                : 'bg-red-100 text-red-700 dark:bg-[#450a0a] dark:text-red-300'
            }`}
            aria-hidden="true"
          >
            {props.hme.isActive ? (
              labelInitial
            ) : (
              <FontAwesomeIcon icon={faBan} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate text-sm font-semibold text-text-light dark:text-text-dark">
                {label}
              </span>
              {!props.hme.isActive && (
                <span className="shrink-0 text-xs font-medium text-red-700 dark:text-red-300">
                  Deactivated
                </span>
              )}
            </span>
            <span className="block truncate text-xs text-muted-light dark:text-muted-dark">
              {props.hme.hme}
            </span>
          </span>
          <FontAwesomeIcon
            icon={faChevronDown}
            className={`shrink-0 px-1 text-xs text-muted-light transition-transform dark:text-muted-dark ${
              props.isExpanded ? 'rotate-180' : ''
            }`}
          />
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            className={ICON_BUTTON_CLASS_NAME}
            onClick={copy}
            title={isCopied ? 'Copied' : 'Copy address'}
            aria-label={isCopied ? 'Copied' : 'Copy address'}
          >
            <FontAwesomeIcon icon={isCopied ? faCheck : faClipboard} />
          </button>
          <button
            type="button"
            className={ICON_BUTTON_CLASS_NAME}
            onClick={autofill}
            aria-disabled={isAutofilling || undefined}
            title="Autofill address"
            aria-label="Autofill address"
          >
            {isAutofilling ? (
              <LoadingIndicator label="Autofilling address" />
            ) : (
              <FontAwesomeIcon icon={faPenToSquare} />
            )}
          </button>
        </div>
      </div>
      <StatusMessage
        message={addressActionFeedbackMessage(feedback)}
        isError={feedback?.kind === 'error'}
        className="px-3 pb-2"
      />
      {props.isExpanded && (
        <div
          id={detailsId}
          className="border-t border-line-light dark:border-line-dark bg-elevated-light dark:bg-surface-dark p-3"
        >
          <HmeDetails
            client={props.client}
            hme={props.hme}
            pendingAction={pendingAction}
            onPendingActionChange={setPendingAction}
            activationCallback={props.activationCallback}
            deletionCallback={props.deletionCallback}
            onSessionExpired={props.onSessionExpired}
          />
        </div>
      )}
    </li>
  );
};

// A cached list that cannot be read or has an unexpected shape is ignored, so
// that the list is loaded from iCloud instead.
const readCachedHmeList = async (
  client: ICloudClient
): Promise<ListHmeResult | undefined> => {
  try {
    const cached = await getCachedHmeList(client);
    const { hmeEmails, forwardToEmails }: Partial<ListHmeResult> = cached ?? {};
    if (
      Array.isArray(hmeEmails) &&
      hmeEmails.every((hme) => typeof hme === 'object' && hme !== null) &&
      (forwardToEmails === undefined || Array.isArray(forwardToEmails))
    ) {
      return cached;
    }
  } catch (e) {
    console.debug('Could not read the cached addresses', e);
  }
  return undefined;
};

const sortByNewest = (hmeEmails: HmeEmail[]): HmeEmail[] =>
  [...hmeEmails].sort((a, b) => b.createTimestamp - a.createTimestamp);

const REFRESH_FAILED_COPY = "Couldn't refresh — showing saved addresses";

const HmeManager = (props: {
  client: ICloudClient;
  isUnreachable: boolean;
  onSessionExpired: () => void;
  onCreateAddress: () => void;
}) => {
  const { onSessionExpired } = props;
  const [fetchedHmeEmails, setFetchedHmeEmails] = useState<HmeEmail[]>();
  // Shown in place of the list when there is nothing to show, and as a
  // notice above it when saved addresses are shown instead.
  const [hmeEmailsError, setHmeEmailsError] = useState<string>();
  const [isFetching, setIsFetching] = useState(true);
  const [fetchCount, setFetchCount] = useState(0);
  const [searchPrompt, setSearchPrompt] = useState<string>();
  const [expandedHmeId, setExpandedHmeId] = useState<string>();

  // Whitespace alone is not a search.
  const searchQuery = searchPrompt?.trim() ?? '';
  const searchIndex = useMemo(
    () => fetchedHmeEmails && createHmeSearchIndex(fetchedHmeEmails),
    [fetchedHmeEmails]
  );
  const searchResults = useMemo(
    () =>
      searchQuery && searchIndex
        ? searchIndex.search(searchQuery).map((result) => result.item)
        : undefined,
    [searchIndex, searchQuery]
  );

  useEffect(() => {
    let isMounted = true;
    const fetchHmeList = async () => {
      setIsFetching(true);
      // Changes made while the lists below load may be missing from them, so
      // they are applied again before a list is shown.
      const mark = markLocalChanges();
      const showList = (result: ListHmeResult) =>
        setFetchedHmeEmails(
          sortByNewest(
            withLocalChangesSince(mark, props.client, result).hmeEmails
          )
        );
      try {
        const cached = await readCachedHmeList(props.client);
        if (!isMounted) return;
        if (cached) showList(cached);

        const result = await refreshHmeListCache(props.client);
        if (isMounted) {
          showList(result);
          setHmeEmailsError(undefined);
        }
      } catch (e) {
        if (!isMounted) return;
        if (isAuthError(e)) {
          onSessionExpired();
        } else {
          setHmeEmailsError(toUserMessage(e));
        }
      } finally {
        if (isMounted) setIsFetching(false);
      }
    };

    fetchHmeList().catch(console.error);
    return () => {
      isMounted = false;
    };
  }, [props.client, onSessionExpired, fetchCount]);

  const onRetryClick = () => setFetchCount((count) => count + 1);

  // While iCloud is unreachable, the popup shows its own notice and Retry.
  const refreshNotice = hmeEmailsError !== undefined &&
    !props.isUnreachable && (
      <ErrorMessage>
        <div className="flex items-center justify-between gap-2">
          <span>{REFRESH_FAILED_COPY}</span>
          <FooterButton
            label="Retry"
            icon={faRefresh}
            busy={isFetching}
            onClick={onRetryClick}
          />
        </div>
      </ErrorMessage>
    );

  // Addresses are matched by ID, as the list may have been refreshed since
  // the request started.
  const activationCallbackFactory =
    (anonymousId: string) => (isActive: boolean) => {
      const setIsActive = (hmeEmail: HmeEmail): HmeEmail => ({
        ...hmeEmail,
        isActive,
      });
      setFetchedHmeEmails((prevFetchedHmeEmails) =>
        prevFetchedHmeEmails?.map((item) =>
          item.anonymousId === anonymousId ? setIsActive(item) : item
        )
      );
      updateCachedHmeList(
        props.client,
        updateCachedEmail(anonymousId, setIsActive)
      ).catch(console.debug);
    };

  const deletionCallbackFactory = (anonymousId: string) => () => {
    setExpandedHmeId((currentId) =>
      currentId === anonymousId ? undefined : currentId
    );
    setFetchedHmeEmails((prevFetchedHmeEmails) =>
      prevFetchedHmeEmails?.filter((item) => item.anonymousId !== anonymousId)
    );
    updateCachedHmeList(props.client, removeCachedEmail(anonymousId)).catch(
      console.debug
    );
  };

  const hmeListGrid = (fetchedHmeEmails: HmeEmail[]) => {
    const hmeEmails = searchResults ?? fetchedHmeEmails;

    const searchBox = (
      <div className="relative">
        <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
          <FontAwesomeIcon className="text-blue-500" icon={faSearch} />
        </div>
        <input
          type="search"
          value={searchPrompt || ''}
          className="block min-h-[42px] w-full rounded-lg border border-zinc-500 bg-control-light pl-10 pr-3 text-sm text-text-light placeholder-muted-light focus:border-primary-light focus:outline-none focus:ring-1 focus:ring-primary-light dark:bg-control-dark dark:text-text-dark dark:placeholder-muted-dark dark:focus:border-blue-400 dark:focus:ring-blue-400"
          placeholder="Search addresses"
          aria-label="Search addresses"
          onChange={(e) => {
            setSearchPrompt(e.target.value);
          }}
        />
      </div>
    );

    const noSearchResult = (
      <div className="rounded-xl border border-dashed border-line-light p-6 text-center text-sm text-muted-light dark:border-line-dark dark:text-muted-dark">
        No addresses match &quot;{searchQuery}&quot;
      </div>
    );

    // The popup's main area is the only scroll container. Its scroll padding
    // keeps focused rows clear of the sticky search bar.
    return (
      <div className="min-w-0">
        <div className="sticky top-0 z-10 border-b border-line-light bg-background-light p-3 dark:border-line-dark dark:bg-background-dark">
          {searchBox}
        </div>
        <div className="space-y-2 p-3">
          {refreshNotice}
          {hmeEmails.length === 0 && searchQuery ? (
            noSearchResult
          ) : (
            <ul className="space-y-2">
              {hmeEmails.map((hme) => (
                <HmeListItem
                  key={hme.anonymousId}
                  client={props.client}
                  hme={hme}
                  isExpanded={expandedHmeId === hme.anonymousId}
                  onToggleSettings={() =>
                    setExpandedHmeId((currentId) =>
                      currentId === hme.anonymousId
                        ? undefined
                        : hme.anonymousId
                    )
                  }
                  activationCallback={activationCallbackFactory(
                    hme.anonymousId
                  )}
                  deletionCallback={deletionCallbackFactory(hme.anonymousId)}
                  onSessionExpired={onSessionExpired}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  };

  const emptyState = (
    <div className="space-y-3 rounded-xl border border-line-light bg-surface-light p-6 text-center text-sm text-muted-light dark:border-line-dark dark:bg-surface-dark dark:text-muted-dark">
      <p>No addresses yet</p>
      <button
        type="button"
        className={buttonClassName({ size: 'compact', fullWidth: false })}
        onClick={props.onCreateAddress}
      >
        <FontAwesomeIcon icon={faPlus} />
        Create an address
      </button>
    </div>
  );

  const resolveMainChildComponent = (): ReactNode => {
    if (fetchedHmeEmails === undefined && isFetching) {
      return (
        <div className="flex flex-1 items-center justify-center p-3">
          <LoadingIndicator label="Loading addresses" />
        </div>
      );
    }

    if (fetchedHmeEmails === undefined && hmeEmailsError !== undefined) {
      return (
        <div className="space-y-3 p-3">
          <ErrorMessage>{hmeEmailsError}</ErrorMessage>
          {!props.isUnreachable && (
            <LoadingButton
              type="button"
              loading={isFetching}
              onClick={onRetryClick}
            >
              <FontAwesomeIcon icon={faRefresh} />
              Retry
            </LoadingButton>
          )}
        </div>
      );
    }

    if (!fetchedHmeEmails || fetchedHmeEmails.length === 0) {
      return (
        <div className="space-y-3 p-3">
          {refreshNotice}
          {emptyState}
        </div>
      );
    }

    return hmeListGrid(fetchedHmeEmails);
  };

  return (
    <div className="flex min-h-full flex-col text-base">
      <h2 className="sr-only">Your addresses</h2>
      {resolveMainChildComponent()}
    </div>
  );
};

const constructClient = (clientState: ClientState): ICloudClient => {
  return new ICloudClient(
    clientState.setupUrl,
    clientState.webservices,
    clientState
  );
};

// Only these fields change which session and endpoint a client talks to.
// Comparing them, instead of the whole clientState, stops refreshed values of
// other webservices from re-creating clients or re-writing clientState.
const clientIdentityKey = (
  clientState: Store['clientState']
): string | undefined =>
  clientState === undefined
    ? undefined
    : JSON.stringify([
        clientState.setupUrl,
        clientState.clientId,
        clientState.dsid,
        clientState.webservices?.premiummailsettings?.url,
      ]);

// Keeps one client per identity so that unrelated popup re-renders do not
// restart the generate and list requests of views that depend on it. The
// client is kept in state, updated during render when the identity changes,
// so that it is built from the full stored webservices.
const useIdentityStableClient = (
  clientState: Store['clientState']
): ICloudClient | undefined => {
  const identityKey = clientIdentityKey(clientState);
  const [current, setCurrent] = useState<{
    identityKey?: string;
    client?: ICloudClient;
  }>({});

  if (current.identityKey === identityKey) {
    return current.client;
  }

  const next = {
    identityKey,
    client:
      clientState === undefined ? undefined : constructClient(clientState),
  };
  setCurrent(next);
  return next.client;
};

const requireClient = (client: ICloudClient | undefined): ICloudClient => {
  if (client === undefined) {
    throw new Error('Cannot render an authenticated view without a client');
  }

  return client;
};

type SessionProps = {
  isUnreachable: boolean;
  onSessionExpired: () => void;
};

const transitionToNextStateElement = (
  state: PopupState,
  client: ICloudClient | undefined,
  signInProps: SignInInstructionsProps,
  sessionProps: SessionProps,
  onCreateAddress: () => void
): ReactElement => {
  switch (state) {
    case PopupState.SignedOut: {
      return <SignInInstructions {...signInProps} />;
    }
    case PopupState.Authenticated: {
      return (
        <HmeGenerator
          client={requireClient(client)}
          onSessionExpired={sessionProps.onSessionExpired}
        />
      );
    }
    case PopupState.AuthenticatedAndManaging: {
      return (
        <HmeManager
          client={requireClient(client)}
          {...sessionProps}
          onCreateAddress={onCreateAddress}
        />
      );
    }
    default: {
      const exhaustivenessCheck: never = state;
      throw new Error(`Unhandled PopupState case: ${exhaustivenessCheck}`);
    }
  }
};

const Disclaimer = () => {
  return (
    <div className="space-y-1.5 text-xs leading-5 text-muted-light dark:text-muted-dark">
      <p className="mb-0">
        Not affiliated with Apple. Provided as-is, without warranty.
      </p>
      <p className="mb-0 flex flex-wrap gap-x-2 gap-y-1">
        <Link href="https://github.com/xenos1337/apple-hme">Source</Link>
        <span aria-hidden="true">·</span>
        <Link href="https://axvant.com/imprint">Imprint</Link>
        <span aria-hidden="true">·</span>
        <Link href="https://github.com/xenos1337/apple-hme/blob/main/LICENSE">
          License
        </Link>
      </p>
    </div>
  );
};

const SELECT_FWD_TO_SIGNED_OUT_CTA_COPY =
  'To select a new forward-to address, you first need to sign in by following the instructions in the extension popup.';

const SelectFwdToForm = (props: { onSessionExpired: () => void }) => {
  const { onSessionExpired } = props;
  // The address saved on iCloud, and the one the user picked but has not
  // saved yet. Loaded lists only update the saved address, so that they do
  // not undo the user's pick.
  const [savedFwdToEmail, setSavedFwdToEmail] = useState<string>();
  const [pickedFwdToEmail, setPickedFwdToEmail] = useState<string>();
  const [fwdToEmails, setFwdToEmails] = useState<string[]>();
  const [isFetching, setIsFetching] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [listHmeError, setListHmeError] = useState<string>();
  const [updateFwdToError, setUpdateFwdToError] = useState<string>();
  const [isUnreachable, setIsUnreachable] = useState(false);
  const [clientState, setClientState, isClientStateLoading] =
    useBrowserStorageState('clientState', undefined);
  const isMountedRef = useIsMountedRef();
  const savedTimeoutRef = useRef<number>();

  useEffect(() => () => window.clearTimeout(savedTimeoutRef.current), []);

  const showSaved = (isShown: boolean) => {
    window.clearTimeout(savedTimeoutRef.current);
    setIsSaved(isShown);
    if (isShown) {
      savedTimeoutRef.current = window.setTimeout(
        () => setIsSaved(false),
        FEEDBACK_DURATION_MS
      );
    }
  };

  // A pick that is no longer offered falls back to the saved address.
  const selectedFwdToEmail =
    pickedFwdToEmail !== undefined && fwdToEmails?.includes(pickedFwdToEmail)
      ? pickedFwdToEmail
      : savedFwdToEmail;
  const hasUnsavedChange =
    selectedFwdToEmail !== undefined && selectedFwdToEmail !== savedFwdToEmail;

  useEffect(() => {
    let isMounted = true;
    const fetchHmeList = async () => {
      setListHmeError(undefined);
      setIsUnreachable(false);
      setIsFetching(true);

      // A Forward To address saved while the lists below load is applied to
      // them again.
      const mark = markLocalChanges();
      let cached: ListHmeResult | undefined;
      try {
        if (clientState?.setupUrl === undefined) {
          setListHmeError(SELECT_FWD_TO_SIGNED_OUT_CTA_COPY);
          return;
        }

        const client = new ICloudClient(
          clientState.setupUrl,
          clientState.webservices,
          clientState
        );
        const stored = await readCachedHmeList(client);
        if (!isMounted) return;
        if (stored) {
          cached = withLocalChangesSince(mark, client, stored);
          setFwdToEmails(cached.forwardToEmails);
          setSavedFwdToEmail(cached.selectedForwardTo);
          setIsFetching(false);
        }

        const authState = await client.getAuthState();
        if (!isMounted) return;

        if (authState === 'signedOut') {
          onSessionExpired();
          return;
        }

        if (authState === 'unknown') {
          // Keep showing the cached addresses; only fail without them.
          if (cached) {
            setIsUnreachable(true);
          } else {
            setListHmeError(ICLOUD_UNREACHABLE_COPY);
          }
          return;
        }

        const nextClientState = toClientState(client, clientState);
        if (
          clientIdentityKey(clientState) !== clientIdentityKey(nextClientState)
        ) {
          setClientState(nextClientState);
        }

        const result = withLocalChangesSince(
          mark,
          client,
          await refreshHmeListCache(client)
        );
        if (isMounted) {
          setFwdToEmails((prevState) =>
            isEqual(prevState, result.forwardToEmails)
              ? prevState
              : result.forwardToEmails
          );
          setSavedFwdToEmail(result.selectedForwardTo);
        }
      } catch (e) {
        if (!isMounted) return;
        if (isAuthError(e)) {
          onSessionExpired();
        } else if (!cached) {
          setListHmeError(toUserMessage(e));
        }
      } finally {
        if (isMounted) setIsFetching(false);
      }
    };

    !isClientStateLoading && fetchHmeList().catch(console.error);
    return () => {
      isMounted = false;
    };
  }, [clientState, isClientStateLoading, setClientState, onSessionExpired]);

  const onSelectedFwdToSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (isSubmitting) return;

    setUpdateFwdToError(undefined);
    showSaved(false);
    if (clientState === undefined) {
      console.error('onSelectedFwdToSubmit: clientState is undefined');
      setUpdateFwdToError(SELECT_FWD_TO_SIGNED_OUT_CTA_COPY);
      return;
    }
    if (!selectedFwdToEmail) {
      setUpdateFwdToError('No forward-to address has been selected.');
      return;
    }

    const fwdToEmail = selectedFwdToEmail;
    setIsSubmitting(true);
    try {
      const client = new ICloudClient(
        clientState.setupUrl,
        clientState.webservices,
        clientState
      );
      const pms = new PremiumMailSettings(client);
      await pms.updateForwardToHme(fwdToEmail);
      updateCachedHmeList(client, setCachedForwardTo(fwdToEmail)).catch(
        console.debug
      );
      if (!isMountedRef.current) return;
      // A list that loaded during the update may have shown the old address.
      setSavedFwdToEmail(fwdToEmail);
      setPickedFwdToEmail(undefined);
      showSaved(true);
    } catch (e) {
      if (!isMountedRef.current) return;
      if (isAuthError(e)) {
        onSessionExpired();
      } else {
        setUpdateFwdToError(toUserMessage(e));
      }
    } finally {
      if (isMountedRef.current) setIsSubmitting(false);
    }
  };

  // Once addresses are shown, reloading them keeps them on screen.
  if (isFetching && fwdToEmails === undefined) {
    return (
      <div className="flex min-h-[120px] items-center justify-center">
        <LoadingIndicator label="Loading forwarding addresses" />
      </div>
    );
  }

  if (listHmeError !== undefined) {
    return (
      <div className="p-3">
        <ErrorMessage inset>{listHmeError}</ErrorMessage>
      </div>
    );
  }

  return (
    <form onSubmit={onSelectedFwdToSubmit}>
      <div>
        {fwdToEmails?.map((fwdToEmail, key) => {
          const isSelected = fwdToEmail === selectedFwdToEmail;

          return (
            <label
              htmlFor={`radio-${key}`}
              className={`popup-option flex min-h-[48px] cursor-pointer items-center gap-3 px-3 py-2 text-sm ${
                isSelected ? 'popup-option-selected' : ''
              }`}
              key={fwdToEmail}
            >
              <input
                onChange={() => {
                  setPickedFwdToEmail(fwdToEmail);
                  showSaved(false);
                }}
                checked={isSelected}
                id={`radio-${key}`}
                type="radio"
                disabled={isSubmitting}
                name="forward-to-email"
                className="popup-choice-control"
              />
              <span className="min-w-0 break-all text-text-light dark:text-text-dark">
                {fwdToEmail}
              </span>
            </label>
          );
        })}
      </div>
      <div className="space-y-2 p-3">
        <LoadingButton loading={isSubmitting} disabled={!hasUnsavedChange}>
          Save changes
        </LoadingButton>
        <StatusMessage message={isSaved ? 'Saved' : undefined} />
        {isUnreachable && (
          <ErrorMessage inset>{ICLOUD_UNREACHABLE_COPY}</ErrorMessage>
        )}
        {updateFwdToError && (
          <ErrorMessage inset>{updateFwdToError}</ErrorMessage>
        )}
      </div>
    </form>
  );
};

const AutofillForm = () => {
  const [options, setOptions, isOptionsLoading] = useBrowserStorageState(
    'iCloudHmeOptions',
    DEFAULT_STORE.iCloudHmeOptions
  );
  const normalisedOptions = normaliseOptions(options);

  return (
    <form className="p-4">
      <label
        htmlFor="checkbox-contextMenu"
        className="flex cursor-pointer items-start gap-3 text-sm"
      >
        <input
          onChange={() =>
            setOptions({
              ...normalisedOptions,
              autofill: {
                contextMenu: !normalisedOptions.autofill.contextMenu,
              },
            })
          }
          checked={normalisedOptions.autofill.contextMenu}
          id="checkbox-contextMenu"
          type="checkbox"
          name="checkbox-contextMenu"
          disabled={isOptionsLoading}
          className="popup-choice-control mt-0.5"
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium text-text-light dark:text-text-dark">
            Context menu autofill
          </span>
          <span className="text-xs leading-5 text-muted-light dark:text-muted-dark">
            Offer Hide My Email addresses from the browser context menu.
          </span>
        </span>
      </label>
    </form>
  );
};

const SettingsSection = (props: {
  title: string;
  description?: string;
  children: ReactNode;
}) => {
  return (
    <section className="mb-5 last:mb-0">
      <div className="flex items-end justify-between gap-2 px-1 pb-1.5">
        <div>
          <h2 className="mb-0 text-sm font-medium text-text-light dark:text-text-dark">
            {props.title}
          </h2>
          {props.description && (
            <p className="mb-0 mt-0.5 text-xs leading-5 text-muted-light dark:text-muted-dark">
              {props.description}
            </p>
          )}
        </div>
      </div>
      <div className="popup-settings-card">{props.children}</div>
    </section>
  );
};

const Options = (props: {
  client?: ICloudClient;
  signOutCallback?: () => void;
  onSessionExpired: () => void;
}) => {
  return (
    <TitledComponent title="Apple Hide My Email" subtitle="Settings" hideHeader>
      <div className="space-y-5 px-3 py-3">
        <SettingsSection
          title="Forward-to address"
          description="Choose where new Hide My Email messages are delivered."
        >
          <SelectFwdToForm onSessionExpired={props.onSessionExpired} />
        </SettingsSection>
        <SettingsSection
          title="Autofill"
          description="Control how addresses are offered while browsing."
        >
          <AutofillForm />
        </SettingsSection>
        <SettingsSection title="About">
          <div className="px-4 py-3">
            <Disclaimer />
          </div>
        </SettingsSection>
        {props.client && props.signOutCallback && (
          <SettingsSection
            title="Account"
            description="Signs you out of iCloud in this browser, not just this extension."
          >
            <div className="p-1">
              <SignOutButton
                callback={props.signOutCallback}
                client={props.client}
              />
            </div>
          </SettingsSection>
        )}
      </div>
    </TitledComponent>
  );
};

type PopupView = 'vault' | 'generator' | 'settings';

const BottomNavigation = (props: {
  activeView: PopupView;
  onNavigate: (view: PopupView) => void;
}) => {
  const items: Array<{ view: PopupView; label: string; icon: IconDefinition }> =
    [
      { view: 'vault', label: 'Addresses', icon: faList },
      { view: 'generator', label: 'New', icon: faPlus },
      { view: 'settings', label: 'Settings', icon: faCog },
    ];

  return (
    <nav
      aria-label="Primary"
      className="popup-nav border-t border-line-light dark:border-line-dark bg-surface-light dark:bg-surface-dark p-1"
    >
      <ul className="flex m-0 p-0 list-none">
        {items.map((item) => {
          const isActive = props.activeView === item.view;
          // The active item's colours are set in index.css.
          return (
            <li className="flex-1" key={item.view}>
              <button
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => props.onNavigate(item.view)}
                className={`w-full min-h-[56px] rounded-lg flex flex-col gap-0.5 items-center justify-center px-2 text-xs font-medium ${INSET_FOCUS_RING_CLASS_NAME} ${
                  isActive
                    ? ''
                    : 'text-muted-light hover:bg-zinc-200 hover:text-actionHover-light dark:text-muted-dark dark:hover:bg-zinc-800 dark:hover:text-blue-300'
                }`}
              >
                <FontAwesomeIcon icon={item.icon} className="text-lg" />
                <span>{item.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

const Popup = () => {
  const [state, setState, isStateLoading] = useBrowserStorageState(
    'popupState',
    PopupState.SignedOut
  );
  const [clientState, setClientState, isClientStateLoading] =
    useBrowserStorageState('clientState', undefined);
  const [selectedView, setSelectedView] = useState<PopupView>();
  const client = useIdentityStableClient(clientState);
  const [isOpening, setIsOpening] = useState(true);
  const [isChecking, setIsChecking] = useState(false);
  const [isUnreachable, setIsUnreachable] = useState(false);
  const [viewKey, setViewKey] = useState(0);
  // Whether the extension may access iCloud; undefined until checked.
  const [hasAccess, setHasAccess] = useState<boolean>();
  // Only the latest access check may update the popup.
  const latestAccessCheckRef = useRef(0);
  // Only the latest session check may update the popup.
  const latestCheckRef = useRef(0);
  // The identity of the last stored session that was checked, so that the
  // popup's own updates to clientState do not trigger another validation.
  const checkedIdentityRef = useRef<string>();
  const hasCheckedOnOpenRef = useRef(false);

  const checkAccess = useCallback(async (): Promise<boolean> => {
    const checkId = ++latestAccessCheckRef.current;
    const granted = await hasICloudAccess();
    if (checkId === latestAccessCheckRef.current) setHasAccess(granted);
    return granted;
  }, []);

  // Access is checked before the session, and again whenever the extension's
  // permissions change while the popup is open.
  useEffect(() => {
    const onPermissionsChanged = () => {
      checkAccess().catch(console.error);
    };

    onPermissionsChanged();
    browser.permissions.onAdded.addListener(onPermissionsChanged);
    browser.permissions.onRemoved.addListener(onPermissionsChanged);
    return () => {
      browser.permissions.onAdded.removeListener(onPermissionsChanged);
      browser.permissions.onRemoved.removeListener(onPermissionsChanged);
    };
  }, [checkAccess]);

  // Without access, iCloud rejects every request, which says nothing about
  // the session. Running checks are therefore ignored, and the session is
  // checked again once access is allowed.
  useEffect(() => {
    if (hasAccess !== false) return;

    latestCheckRef.current += 1;
    hasCheckedOnOpenRef.current = false;
    checkedIdentityRef.current = undefined;
    setIsChecking(false);
    setIsUnreachable(false);
  }, [hasAccess]);

  // Looks for a signed-in account on Apple's default and China setup
  // services when no session is stored.
  const detectSession = useCallback(async (): Promise<void> => {
    const checkId = ++latestCheckRef.current;
    setIsChecking(true);
    try {
      const { authState, client } = await detectAuthenticatedClient();
      if (checkId !== latestCheckRef.current) return;

      setIsUnreachable(authState === 'unknown');
      if (client !== undefined) {
        const nextClientState = toClientState(client);
        checkedIdentityRef.current = clientIdentityKey(nextClientState);
        setClientState(nextClientState);
        updateContextMenu(true);
      }
    } finally {
      if (checkId === latestCheckRef.current) setIsChecking(false);
      setIsOpening(false);
    }
  }, [setClientState]);

  // Clears the stored session and the cached addresses once iCloud has
  // rejected the session, which shows the sign-in instructions. If access to
  // iCloud was withdrawn meanwhile, the rejection does not count, and the
  // access instructions are shown instead.
  const clearRejectedSession = useCallback(async (): Promise<void> => {
    if (!(await checkAccess())) return;

    checkedIdentityRef.current = undefined;
    setState(PopupState.SignedOut);
    setClientState(undefined);
    performDeauthSideEffects();
  }, [checkAccess, setClientState, setState]);

  // Only a confirmed sign-out leaves the signed-in views. When iCloud cannot
  // be reached, the session and the cached addresses are kept.
  const validateSession = useCallback(
    async (storedState: ClientState): Promise<AuthState | undefined> => {
      const checkId = ++latestCheckRef.current;
      setIsChecking(true);
      try {
        const client = constructClient(storedState);
        const authState = await client.getAuthState();
        if (checkId !== latestCheckRef.current) return undefined;

        setIsUnreachable(authState === 'unknown');
        if (authState === 'signedOut') {
          await clearRejectedSession();
        } else if (authState === 'authenticated') {
          const nextClientState = toClientState(client, storedState);
          const nextIdentityKey = clientIdentityKey(nextClientState);
          if (clientIdentityKey(storedState) !== nextIdentityKey) {
            checkedIdentityRef.current = nextIdentityKey;
            setClientState(nextClientState);
          }
        }
        return authState;
      } finally {
        if (checkId === latestCheckRef.current) setIsChecking(false);
      }
    },
    [clearRejectedSession, setClientState]
  );

  // Called by the views when iCloud rejects the session during a request.
  // It is stable, so that it does not restart the views' requests.
  const onSessionExpired = useCallback(() => {
    // Ignore the result of a session check that is still running.
    latestCheckRef.current += 1;
    setIsChecking(false);
    setIsUnreachable(false);
    clearRejectedSession().catch(console.error);
  }, [clearRejectedSession]);

  useEffect(() => {
    if (!hasAccess || isClientStateLoading || hasCheckedOnOpenRef.current) {
      return;
    }
    hasCheckedOnOpenRef.current = true;

    if (clientState === undefined) {
      detectSession().catch(console.error);
    } else {
      setIsOpening(false);
    }
  }, [hasAccess, clientState, isClientStateLoading, detectSession]);

  useEffect(() => {
    if (!hasAccess || isClientStateLoading || clientState === undefined) {
      return;
    }

    const identityKey = clientIdentityKey(clientState);
    if (checkedIdentityRef.current === identityKey) return;
    checkedIdentityRef.current = identityKey;

    validateSession(clientState).catch(console.error);
  }, [hasAccess, clientState, isClientStateLoading, validateSession]);

  useEffect(() => {
    if (state === PopupState.Authenticated) {
      setSelectedView('generator');
    } else if (state === PopupState.AuthenticatedAndManaging) {
      setSelectedView('vault');
    }
  }, [state]);

  if (
    hasAccess === undefined ||
    isStateLoading ||
    isClientStateLoading ||
    (hasAccess && clientState === undefined && isOpening)
  ) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-background-light p-4 text-text-light dark:bg-background-dark dark:text-text-dark">
        <LoadingIndicator label="Loading popup" />
      </div>
    );
  }

  const currentState =
    clientState !== undefined && state === PopupState.SignedOut
      ? PopupState.AuthenticatedAndManaging
      : (state as PopupState);

  // Without access, the stored session is kept but not used.
  const isAuthenticated =
    hasAccess &&
    clientState !== undefined &&
    currentState !== PopupState.SignedOut;
  const optionsClient =
    clientState?.setupUrl !== undefined ? client : undefined;
  // Until the user navigates, show the view saved in popupState so that a
  // saved generator view does not briefly mount the address list first.
  const activeView: PopupView =
    selectedView ??
    (state === PopupState.Authenticated ? 'generator' : 'vault');

  const onNavigate = (view: PopupView) => {
    setSelectedView(view);
    if (view === 'vault') {
      setState(PopupState.AuthenticatedAndManaging);
    } else if (view === 'generator') {
      setState(PopupState.Authenticated);
    }
  };

  const onSignOut = () => {
    // Ignore the result of a session check that is still running.
    latestCheckRef.current += 1;
    checkedIdentityRef.current = undefined;
    setIsChecking(false);
    setIsUnreachable(false);
    setSelectedView('generator');
    setState(PopupState.SignedOut);
    setClientState(undefined);
  };

  const onRetry = async () => {
    if (clientState === undefined) return;

    if ((await validateSession(clientState)) === 'authenticated') {
      // Reload the views whose requests failed while iCloud was unreachable.
      setViewKey((key) => key + 1);
    }
  };

  const signInProps: SignInInstructionsProps = {
    isChecking,
    isUnreachable,
    onCheckAgain: () => {
      detectSession().catch(console.error);
    },
  };

  const sessionProps: SessionProps = { isUnreachable, onSessionExpired };
  const onCreateAddress = () => onNavigate('generator');

  const renderActiveView = () => {
    if (!hasAccess) {
      return (
        <AccessInstructions
          onGranted={() => {
            checkAccess().catch(console.error);
          }}
        />
      );
    }

    if (!isAuthenticated) {
      return transitionToNextStateElement(
        PopupState.SignedOut,
        client,
        signInProps,
        sessionProps,
        onCreateAddress
      );
    }

    if (activeView === 'settings') {
      return (
        <Options
          client={optionsClient}
          signOutCallback={onSignOut}
          onSessionExpired={onSessionExpired}
        />
      );
    }

    return transitionToNextStateElement(
      activeView === 'generator'
        ? PopupState.Authenticated
        : PopupState.AuthenticatedAndManaging,
      client,
      signInProps,
      sessionProps,
      onCreateAddress
    );
  };

  const isAddressListShown = isAuthenticated && activeView === 'vault';

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background-light dark:bg-background-dark text-text-light dark:text-text-dark">
      <header className="flex items-center justify-between gap-3 border-b border-line-light dark:border-line-dark bg-surface-light/90 dark:bg-surface-dark/90 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <h1 className="text-xl font-semibold tracking-tight">
            Hide My Email
          </h1>
          <a
            href={browser.runtime.getURL('userguide.html')}
            target="_blank"
            rel="noreferrer"
            className={ICON_BUTTON_CLASS_NAME}
            title="Help"
            aria-label="Help"
          >
            <FontAwesomeIcon icon={faQuestionCircle} />
          </a>
        </div>
        <div className="flex items-center gap-2">
          {isAuthenticated && activeView !== 'generator' && (
            <button
              type="button"
              onClick={onCreateAddress}
              className={buttonClassName({
                size: 'compact',
                fullWidth: false,
              })}
            >
              <FontAwesomeIcon icon={faPlus} />
              New
            </button>
          )}
          <ThemeSwitch />
        </div>
      </header>
      {isAuthenticated && isUnreachable && (
        <div className="border-b border-line-light dark:border-line-dark px-3 py-2">
          <ErrorMessage>
            <div className="flex items-center justify-between gap-2">
              <span>{ICLOUD_UNREACHABLE_COPY}</span>
              <FooterButton
                label="Retry"
                icon={faRefresh}
                busy={isChecking}
                onClick={onRetry}
              />
            </div>
          </ErrorMessage>
        </div>
      )}
      <main
        key={viewKey}
        className={`min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain ${
          isAddressListShown ? 'scroll-pt-20' : ''
        }`}
      >
        {renderActiveView()}
      </main>
      {isAuthenticated && (
        <BottomNavigation activeView={activeView} onNavigate={onNavigate} />
      )}
    </div>
  );
};

export default Popup;
