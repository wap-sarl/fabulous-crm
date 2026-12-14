import { useSyncExternalStore } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';

/** Read by the inline script of index.html too, which paints the class before the first render: keep both in step. */
const STORAGE_KEY = 'crm.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';
/** ponytail: light until every page is converted, then flip to 'system' so the OS appearance is followed by default. */
const DEFAULT_PREFERENCE: ThemePreference = 'light';

const listeners = new Set<() => void>();

function readPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // Storage unavailable: the default applies.
  }
  return DEFAULT_PREFERENCE;
}

function isDark(preference: ThemePreference): boolean {
  return (
    preference === 'dark' || (preference === 'system' && window.matchMedia(DARK_QUERY).matches)
  );
}

function apply(): void {
  document.documentElement.classList.toggle('dark', isDark(readPreference()));
  for (const listener of listeners) listener();
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener('change', apply);
  return () => {
    listeners.delete(callback);
    media.removeEventListener('change', apply);
  };
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Not remembered across visits, still applied now.
  }
  apply();
}

/** The stored preference (light, dark or system); setting it updates `.dark` on <html> at once. */
export function useTheme(): [ThemePreference, (preference: ThemePreference) => void] {
  const preference = useSyncExternalStore(subscribe, readPreference, () => DEFAULT_PREFERENCE);
  return [preference, setThemePreference];
}
