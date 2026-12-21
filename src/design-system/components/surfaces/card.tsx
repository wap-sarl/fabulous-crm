import type * as React from 'react';
import { cn } from '../../theme/utils';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  clickable?: boolean;
}

function Card({
  className,
  clickable,
  ref,
  ...props
}: CardProps & { ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      className={cn(
        'glass rounded-2xl text-card-foreground',
        clickable &&
          'cursor-pointer transition-[box-shadow,transform] duration-200 hover:shadow-card-hover active:scale-[0.99]',
        className,
      )}
      {...props}
    />
  );
}

export { Card };
