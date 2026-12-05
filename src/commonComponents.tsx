import { faDesktop, faMoon, faSun } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import React, {
  ButtonHTMLAttributes,
  DetailedHTMLProps,
  useEffect,
  useState,
} from 'react';
import { useBrowserStorageState } from './hooks';
import { Store } from './storage';

// Keyboard focus indicators. Outlines keep a gap to the control and do not
// compete with the box shadows that some controls use as borders.
export const FOCUS_RING_CLASS_NAME =
  'focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-light dark:focus-visible:outline-blue-400';

// For controls whose container clips anything drawn outside of them.
export const INSET_FOCUS_RING_CLASS_NAME =
  'focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-light dark:focus-visible:outline-blue-400';

const DANGER_FOCUS_RING_CLASS_NAME =
  'focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 dark:focus-visible:outline-red-400';

// Text inputs show their focus with a thicker, coloured border.
export const TEXT_INPUT_CLASS_NAME =
  'block w-full min-h-[42px] appearance-none rounded-lg border border-zinc-500 bg-control-light px-3 py-2 text-sm text-text-light placeholder-muted-light focus:border-primary-light focus:outline-none focus:ring-1 focus:ring-primary-light disabled:cursor-not-allowed disabled:opacity-60 dark:bg-control-dark dark:text-text-dark dark:placeholder-muted-dark dark:focus:border-blue-400 dark:focus:ring-blue-400';

// Small icon-only buttons, such as those in the header.
export const ICON_BUTTON_CLASS_NAME = `press-scale inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-muted-light hover:bg-zinc-200 hover:text-text-light dark:text-muted-dark dark:hover:bg-zinc-700 dark:hover:text-text-dark ${FOCUS_RING_CLASS_NAME}`;

export type ButtonVariant = 'primary' | 'danger' | 'neutral';
export type ButtonSize = 'default' | 'compact';

const BUTTON_SIZE_CLASS_NAMES: Record<ButtonSize, string> = {
  default: 'min-h-[42px] px-4 py-2',
  compact: 'press-scale min-h-[36px] px-3 py-1.5',
};

const BUTTON_VARIANT_CLASS_NAMES: Record<ButtonVariant, string> = {
  primary: `bg-action-light text-white shadow-sm hover:bg-actionHover-light dark:bg-action-dark dark:text-text-dark dark:shadow-[0_0_0_1px_rgba(255,255,255,0.08)] dark:hover:bg-actionHover-dark ${FOCUS_RING_CLASS_NAME}`,
  danger: `bg-red-600 text-white shadow-sm hover:bg-red-700 dark:bg-red-800 dark:text-text-dark dark:hover:bg-red-700 ${DANGER_FOCUS_RING_CLASS_NAME}`,
  neutral: `border border-zinc-300 bg-control-light text-text-light hover:bg-zinc-100 dark:border-zinc-700 dark:bg-control-dark dark:text-text-dark dark:hover:bg-zinc-800 ${FOCUS_RING_CLASS_NAME}`,
};

const DISABLED_BUTTON_CLASS_NAME =
  'cursor-not-allowed bg-zinc-200 text-zinc-500 dark:bg-zinc-900 dark:text-zinc-500';

export type ButtonStyleProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
};

// Builds the complete class list of a button, so that callers never combine
// utilities that conflict with each other.
export const buttonClassName = ({
  variant = 'primary',
  size = 'default',
  fullWidth = true,
  disabled = false,
}: ButtonStyleProps & { disabled?: boolean } = {}): string =>
  [
    'inline-flex items-center justify-center gap-2 rounded-lg text-center text-sm font-semibold',
    BUTTON_SIZE_CLASS_NAMES[size],
    fullWidth ? 'w-full' : '',
    disabled ? DISABLED_BUTTON_CLASS_NAME : BUTTON_VARIANT_CLASS_NAMES[variant],
  ].join(' ');

export const Logo = () => {
  return (
    <img
      src="logo.svg"
      alt=""
      aria-hidden="true"
      className="mx-auto mb-3 h-12 w-auto"
    />
  );
};

export const LoadingIndicator = (props: {
  label?: string;
  className?: string;
  // Set to false inside a live region, which announces the label itself.
  isLive?: boolean;
}) => {
  const label = props.label || 'Loading';

  return (
    <span
      className={`inline-flex items-center justify-center ${
        props.className || ''
      }`}
      role={props.isLive === false ? undefined : 'status'}
    >
      <span className="popup-loader" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
};

export const LoadingButton = (
  props: {
    loading: boolean;
  } & ButtonStyleProps &
    Omit<
      DetailedHTMLProps<
        ButtonHTMLAttributes<HTMLButtonElement>,
        HTMLButtonElement
      >,
      'className'
    >
) => {
  const {
    loading,
    disabled,
    variant,
    size,
    fullWidth,
    onClick,
    children,
    ...btnHtmlAttrs
  } = props;

  // A busy button stays focusable, so that the keyboard focus does not move
  // to the page while it runs. Its clicks, and form submissions, are ignored.
  const onButtonClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  };

  return (
    <button
      type="submit"
      className={buttonClassName({ variant, size, fullWidth, disabled })}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      {...btnHtmlAttrs}
      onClick={onButtonClick}
    >
      {loading && !disabled ? <LoadingIndicator /> : children}
    </button>
  );
};

export const ErrorMessage = (props: {
  children?: React.ReactNode;
  // Shown as plain text inside a card instead of in a box of its own.
  inset?: boolean;
}) => {
  return (
    <div
      className={`break-words text-sm ${
        props.inset
          ? 'text-red-700 dark:text-red-300'
          : 'rounded-lg border border-red-200 bg-red-50 p-3 text-red-700 dark:border-[#4A2025] dark:bg-[#181112] dark:text-red-300'
      }`}
      role="alert"
    >
      {props.children}
    </div>
  );
};

type ErrorBoundaryProps = {
  children?: React.ReactNode;
  // Clears saved state that could cause the same error again. Offered as a
  // second action next to "Try again" when set.
  onReset?: () => Promise<void>;
  resetLabel?: string;
};

type ErrorBoundaryState = {
  hasError: boolean;
  isResetting: boolean;
};

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, isResetting: false };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  private tryAgain = () => {
    this.setState({ hasError: false, isResetting: false });
  };

  private reset = async () => {
    this.setState({ isResetting: true });
    try {
      await this.props.onReset?.();
    } catch (e) {
      console.error(e);
    }
    this.tryAgain();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-background-light p-6 text-center text-text-light dark:bg-background-dark dark:text-text-dark">
        <div className="space-y-1">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="text-pretty text-sm leading-5 text-muted-light dark:text-muted-dark">
            An unexpected problem occurred.
            {this.props.onReset &&
              ' If it keeps happening, reset to start over.'}
          </p>
        </div>
        <div
          className={`grid w-full gap-3 ${
            this.props.onReset ? 'grid-cols-2' : 'grid-cols-1'
          }`}
        >
          <LoadingButton
            type="button"
            loading={false}
            disabled={this.state.isResetting}
            onClick={this.tryAgain}
          >
            Try again
          </LoadingButton>
          {this.props.onReset && (
            <LoadingButton
              type="button"
              loading={this.state.isResetting}
              onClick={this.reset}
            >
              {this.props.resetLabel || 'Reset'}
            </LoadingButton>
          )}
        </div>
      </div>
    );
  }
}

export const TitledComponent = (props: {
  title: string;
  subtitle: string;
  hideHeader?: boolean;
  children?: React.ReactNode;
}) => {
  const children =
    props.children instanceof Array ? props.children : [props.children];

  return (
    <div className="text-base space-y-4">
      {!props.hideHeader && (
        <div className="text-center">
          <Logo />
          <h1 className="text-3xl font-bold tracking-tight text-balance text-text-light dark:text-text-dark">
            {props.title}
          </h1>
          <h2 className="mt-1 font-medium text-sm text-muted-light dark:text-muted-dark text-balance">
            {props.subtitle}
          </h2>
        </div>
      )}
      {children?.map((child, key) => {
        return (
          child && (
            <React.Fragment key={key}>
              {!props.hideHeader && (
                <hr className="border-line-light dark:border-line-dark" />
              )}
              {child}
            </React.Fragment>
          )
        );
      })}
    </div>
  );
};

export const Link = (
  props: React.DetailedHTMLProps<
    React.AnchorHTMLAttributes<HTMLAnchorElement>,
    HTMLAnchorElement
  >
) => {
  // https://github.com/jsx-eslint/eslint-plugin-react/issues/3284
  // eslint-disable-next-line react/prop-types
  const { className, children, ...restProps } = props;
  return (
    <a
      className={`rounded-sm text-primary-light underline underline-offset-4 hover:text-actionHover-light dark:text-blue-400 dark:hover:text-blue-300 ${FOCUS_RING_CLASS_NAME} ${
        className ?? ''
      }`}
      target="_blank"
      rel="noreferrer"
      {...restProps}
    >
      {children}
    </a>
  );
};

type Theme = Store['theme'];

const THEME_NAMES: Record<Theme, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
};

const NEXT_THEME: Record<Theme, Theme> = {
  light: 'dark',
  dark: 'system',
  system: 'light',
};

const THEME_ICONS = {
  light: faSun,
  dark: faMoon,
  system: faDesktop,
} as const;

// theme-init.js applies the theme from this copy of the stored theme before
// the page renders. storage.local remains the source of truth.
const THEME_MIRROR_KEY = 'theme';

const isTheme = (value: unknown): value is Theme =>
  typeof value === 'string' && value in THEME_NAMES;

// The theme that theme-init.js has already applied to the page.
const readAppliedTheme = (): Theme => {
  try {
    const mirroredTheme = window.localStorage.getItem(THEME_MIRROR_KEY);
    if (isTheme(mirroredTheme)) return mirroredTheme;
  } catch (e) {
    console.debug('Could not read the mirrored theme', e);
  }
  return document.documentElement.classList.contains('light')
    ? 'light'
    : 'dark';
};

const applyTheme = (theme: Theme) => {
  const isDark =
    theme === 'dark' ||
    (theme === 'system' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  const elements = [
    document.documentElement,
    document.body,
    document.getElementById('app-container'),
  ];
  elements.forEach((el) => {
    el?.classList.toggle('dark', isDark);
    el?.classList.toggle('light', !isDark);
  });

  try {
    window.localStorage.setItem(THEME_MIRROR_KEY, theme);
  } catch (e) {
    console.debug('Could not mirror the theme', e);
  }
};

export const ThemeSwitch = () => {
  const [appliedTheme] = useState(readAppliedTheme);
  const [storedTheme, setTheme, isThemeLoading] = useBrowserStorageState(
    'theme',
    appliedTheme
  );
  const theme = isTheme(storedTheme) ? storedTheme : appliedTheme;

  // The theme is applied only once the stored one has loaded, so that the
  // initial value does not undo the theme applied by theme-init.js.
  useEffect(() => {
    if (isThemeLoading) return;
    applyTheme(theme);

    if (theme !== 'system') return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mediaQuery.addEventListener('change', onChange);
    return () => mediaQuery.removeEventListener('change', onChange);
  }, [theme, isThemeLoading]);

  const label = `Theme: ${THEME_NAMES[theme]}. Switch to ${
    THEME_NAMES[NEXT_THEME[theme]]
  }`;

  return (
    <button
      type="button"
      onClick={() => setTheme(NEXT_THEME[theme])}
      className={ICON_BUTTON_CLASS_NAME}
      title={label}
      aria-label={label}
    >
      <FontAwesomeIcon icon={THEME_ICONS[theme]} className="text-lg" />
    </button>
  );
};
