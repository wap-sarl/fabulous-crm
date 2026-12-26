import type { ReactNode } from 'react';
import { PRODUCT_NAME } from '@crm/lib/brand';
import { Logo } from '@crm/design-system';
import { usePublicConfig } from '../config';

type ColorScheme = 'primary' | 'secondary';

interface AuthLayoutProps {
  children: ReactNode;
  title: string;
  subtitle?: string;
  /** Kept for API compatibility — ignored by the centred glass layout. */
  brandingPosition?: 'left' | 'right';
  /** Kept for API compatibility — ignored by the centred glass layout. */
  colorScheme?: ColorScheme;
}

export function AuthLayout({ children, title, subtitle }: AuthLayoutProps) {
  const { config } = usePublicConfig();
  const organization = config?.organizationName;
  // A glass card over the ambient colour field of the page (theme.css, body::before).
  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center overflow-x-hidden px-5 py-10">
      <main className="glass-thick w-full max-w-[400px] rounded-[28px] px-8 py-9 animate-in fade-in-0 zoom-in-96 duration-500 ease-[cubic-bezier(0.32,0.72,0,1)]">
        <header className="flex justify-center">
          <Logo src={config?.logoUrl} label={config?.logoUrl ? organization : undefined} />
        </header>
        {!config?.logoUrl && organization && organization !== PRODUCT_NAME && (
          <p className="mt-4 text-center text-sm font-semibold wrap-anywhere text-soft">
            {organization}
          </p>
        )}
        <h1 className="mt-6 text-center text-[26px]/8 font-bold tracking-[-0.015em] text-ink">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-center text-[15px] text-faint">{subtitle}</p>}
        <div className="mt-7">{children}</div>
      </main>
      <footer className="mt-6 text-xs text-faint">
        © 2026 {config?.logoUrl ? organization : PRODUCT_NAME} · RGPD
      </footer>
    </div>
  );
}
