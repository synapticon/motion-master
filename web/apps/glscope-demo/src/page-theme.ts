// The theme of the page: light or dark. At the first visit it is the theme of the operating system.
// A theme that the user selects is kept in the local storage of the browser for the next visit.

/** The theme of the page. */
export type PageTheme = 'light' | 'dark';

/** The key of the selected theme in the local storage. */
const STORAGE_KEY = 'glscope-demo-theme';

/** The theme that the user selected before, or the theme of the operating system. */
export function initialPageTheme(): PageTheme {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') {
    return stored;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Gives the page a theme. The class `dark` on the root element turns on the `dark:` styles and the
 * dark form controls of the browser. The page switches at once: the class `theme-switch` stops
 * every colour fade until React has rendered the new theme, two frames later.
 */
export function applyPageTheme(theme: PageTheme): void {
  /** The root element. */
  const root = document.documentElement;
  root.classList.add('theme-switch');
  root.classList.toggle('dark', theme === 'dark');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => root.classList.remove('theme-switch'));
  });
}

/** Keeps a theme that the user selected for the next visit. */
export function storePageTheme(theme: PageTheme): void {
  localStorage.setItem(STORAGE_KEY, theme);
}
