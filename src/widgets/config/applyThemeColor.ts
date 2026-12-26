import { follows, hexColorSchema } from '@crm/lib/backend';
import { DEFAULT_PRIMARY_COLOR } from '@crm/lib/brand';

/** The vars we override, so reset can remove exactly this set. */
const MANAGED_VARS = ['--primary', '--primary-foreground', '--brand-point'] as const;

/** The last accent applied, read synchronously at startup so the first paint does not flash the theme default. */
const ACCENT_STORAGE_KEY = 'crm.accent';

/** Choose the higher-contrast text colour for buttons and the active navigation item. */
function foregroundFor(hex: string): string {
  const linear = (offset: number) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
  return (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
}

/** Does nothing on a malformed value, so a bad stored config can never break rendering. */
export function applyPrimaryColor(hex: string): void {
  if (typeof document === 'undefined' || !follows(hexColorSchema, hex)) return;
  // Picking Graphite again must restore the exact brand shades and amber dot.
  if (hex.toLowerCase() === DEFAULT_PRIMARY_COLOR) {
    resetPrimaryColor();
    return;
  }
  const root = document.documentElement.style;
  root.setProperty('--primary', hex);
  root.setProperty('--primary-foreground', foregroundFor(hex));
  root.setProperty('--brand-point', 'var(--primary-foreground)');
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
