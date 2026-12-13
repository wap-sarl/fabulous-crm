import { follows, hexColorSchema } from '@crm/lib/backend';
/** Only the base is overridden: theme.css derives `--primary-strong` / `--primary-soft` from it for each appearance. `--primary-foreground` stays white. */

/** The vars we override, so reset can remove exactly this set. */
const MANAGED_VARS = ['--primary', '--ring'] as const;

/** The last accent applied, read synchronously at startup so the first paint does not flash the theme default. */
const ACCENT_STORAGE_KEY = 'crm.accent';

/** Does nothing on a malformed value, so a bad stored config can never break rendering. */
export function applyPrimaryColor(hex: string): void {
  if (typeof document === 'undefined' || !follows(hexColorSchema, hex)) return;
  const root = document.documentElement.style;
  root.setProperty('--primary', hex);
  root.setProperty('--ring', hex);
  // Remember it so the next load can paint the brand color before React mounts.
  try {
    window.localStorage.setItem(ACCENT_STORAGE_KEY, hex);
  } catch {
    // Storage may be unavailable: the flash prevention is a progressive enhancement, so it is skipped.
  }
}

/** Remove the overrides so the theme.css defaults take over again. */
export function resetPrimaryColor(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  for (const name of MANAGED_VARS) root.removeProperty(name);
  // Drop the cache too, so a cleared config doesn't re-flash a stale accent.
  try {
    window.localStorage.removeItem(ACCENT_STORAGE_KEY);
  } catch {
    // Storage unavailable — nothing cached to remove.
  }
}

/** Runs synchronously before React renders, from the cached accent; `BrandingHead` later reconciles it with the live config. */
export function bootstrapPrimaryColor(): void {
  if (typeof window === 'undefined') return;
  let cached: string | null = null;
  try {
    cached = window.localStorage.getItem(ACCENT_STORAGE_KEY);
  } catch {
    return;
  }
  if (cached && follows(hexColorSchema, cached)) applyPrimaryColor(cached);
}
