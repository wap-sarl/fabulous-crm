import type * as React from 'react';
import { PRODUCT_NAME } from '@crm/lib/brand';
import { cn } from '../../theme/utils';

interface LogoProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Follow the app theme unless a surface explicitly needs a light or dark mark. */
  variant?: 'light' | 'dark';
  /** Custom workspace mark, displayed alongside the organisation name. */
  src?: string | null;
  label?: string;
}

function Logo({
  className,
  variant,
  src,
  label,
  ref,
  ...props
}: LogoProps & { ref?: React.Ref<HTMLDivElement> }) {
  const light = variant === 'light';
  const name = label?.trim() || PRODUCT_NAME;
  return (
    <div ref={ref} className={cn('flex min-w-0 items-center gap-[11px]', className)} {...props}>
      {!src && name === PRODUCT_NAME ? (
        <>
          {variant !== 'light' && (
            <img
              src="/fabulous-crm.svg"
              alt={PRODUCT_NAME}
              width={180}
              height={30}
              className={cn('h-auto max-w-full', !variant && 'dark:hidden')}
            />
          )}
          {variant !== 'dark' && (
            <img
              src="/fabulous-crm-light.svg"
              alt={PRODUCT_NAME}
              width={180}
              height={30}
              className={cn('h-auto max-w-full', !variant && 'hidden dark:block')}
            />
          )}
        </>
      ) : (
        <>
          <img
            src={src || '/favicon.svg'}
            alt=""
            width={33}
            height={33}
            className="size-[33px] shrink-0 rounded-lg object-contain"
          />
          <div className="min-w-0 leading-tight">
            <div
              className={cn('truncate text-[15px] font-bold', light ? 'text-white' : 'text-ink')}
            >
              {name}
            </div>
            <div className={cn('text-xs', light ? 'text-white/70' : 'text-soft')}>
              {src ? 'Espace de travail' : PRODUCT_NAME}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export { Logo };
