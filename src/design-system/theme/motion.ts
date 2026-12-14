import type { Transition } from 'motion/react';

/** One rhythm for the whole app: press and toggles snap, panels glide, pages settle. Exits run at about 60 % of an entrance. */
export const spring = {
  snappy: { type: 'spring', stiffness: 500, damping: 35 },
  smooth: { type: 'spring', stiffness: 300, damping: 30 },
  gentle: { type: 'spring', stiffness: 170, damping: 26 },
} satisfies Record<string, Transition>;

export const exit: Transition = { duration: 0.15, ease: [0.4, 0, 1, 1] };
