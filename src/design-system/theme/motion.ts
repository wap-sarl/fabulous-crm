import type { Transition } from 'motion/react';

/** One rhythm for the whole app: press and toggles snap, panels glide, pages settle. */
export const spring = {
  snappy: { type: 'spring', stiffness: 500, damping: 35 },
  smooth: { type: 'spring', stiffness: 300, damping: 30 },
  gentle: { type: 'spring', stiffness: 170, damping: 26 },
} satisfies Record<string, Transition>;
