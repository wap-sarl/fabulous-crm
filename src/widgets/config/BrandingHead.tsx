import { useEffect } from 'react';
import { PRODUCT_NAME } from '@crm/lib/brand';
import { usePublicConfig } from './ConfigContext';
import { applyPrimaryColor, resetPrimaryColor } from './applyThemeColor';

/** Applies the runtime branding to the document and renders nothing; mount it once, inside `PublicConfigProvider`. */
export function BrandingHead() {
  const { config } = usePublicConfig();
  const faviconUrl = config?.faviconUrl ?? null;
  const organizationName = (config?.setupComplete && config.organizationName) || PRODUCT_NAME;
  const primaryColor = config?.primaryColor;

  useEffect(() => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = faviconUrl ?? '/favicon.svg';
    // An uploaded favicon may be a raster image: without the explicit SVG type, the browser sniffs the real one.
    if (faviconUrl) link.removeAttribute('type');
    else link.type = 'image/svg+xml';
  }, [faviconUrl]);

  useEffect(() => {
    document.title = organizationName;
  }, [organizationName]);

  useEffect(() => {
    // Keep the cached palette during the initial query. Only a resolved null clears it.
    if (primaryColor === undefined) return;
    if (primaryColor) applyPrimaryColor(primaryColor);
    else resetPrimaryColor();
  }, [primaryColor]);

  return null;
}
