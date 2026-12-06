/* eslint-env browser, es2020 */

// Applies the saved theme before the page is first painted, to avoid a colour
// flash. Loaded from <head>, it first applies the copy of the theme mirrored
// in localStorage, which can be read synchronously, and then the theme saved
// in storage.local, which is the source of truth. Keep the logic in sync with
// ThemeSwitch in src/commonComponents.tsx.
(function initTheme() {
  const THEME_KEY = 'theme';
  const THEMES = ['light', 'dark', 'system'];
  const DEFAULT_THEME = 'dark';

  const toggleTheme = (element, isDark) => {
    element?.classList.toggle('dark', isDark);
    element?.classList.toggle('light', !isDark);
  };

  const applyTheme = (theme) => {
    const isDark =
      theme === 'dark' ||
      (theme === 'system' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);

    toggleTheme(document.documentElement, isDark);
    const applyToBody = () => {
      toggleTheme(document.body, isDark);
      toggleTheme(document.getElementById('app-container'), isDark);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', applyToBody, {
        once: true,
      });
    } else {
      applyToBody();
    }
  };

  let mirroredTheme = null;
  try {
    mirroredTheme = window.localStorage.getItem(THEME_KEY);
  } catch (error) {
    console.debug('Failed to read the mirrored theme:', error);
  }
  applyTheme(THEMES.includes(mirroredTheme) ? mirroredTheme : DEFAULT_THEME);

  const extensionApi = globalThis.browser || globalThis.chrome;
  Promise.resolve()
    .then(() => extensionApi.storage.local.get(THEME_KEY))
    .then((storage) => {
      const theme = THEMES.includes(storage[THEME_KEY])
        ? storage[THEME_KEY]
        : DEFAULT_THEME;
      try {
        window.localStorage.setItem(THEME_KEY, theme);
      } catch (error) {
        console.debug('Failed to mirror the theme:', error);
      }
      applyTheme(theme);
    })
    .catch((error) => {
      console.error('Failed to initialize theme:', error);
    });
})();
