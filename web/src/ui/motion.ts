import type { Transition } from 'motion/react';

/** Shared motion vocabulary. Springs carry the "Q弹" feel; expo-out carries calm reveals. */
export const spring = {
  snappy: { type: 'spring', stiffness: 520, damping: 38, mass: 0.9 },
  bouncy: { type: 'spring', stiffness: 430, damping: 19, mass: 0.85 },
  jelly: { type: 'spring', stiffness: 300, damping: 14, mass: 0.8 },
  soft: { type: 'spring', stiffness: 240, damping: 30 },
  gentle: { type: 'spring', stiffness: 150, damping: 24 },
} satisfies Record<string, Transition>;

export const easeOutExpo: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function rise(delay = 0, distance = 14) {
  return {
    initial: { opacity: 0, y: distance },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.7, ease: easeOutExpo, delay },
  };
}

export function pop(delay = 0) {
  return {
    initial: { opacity: 0, scale: 0.92, y: 8 },
    animate: { opacity: 1, scale: 1, y: 0 },
    transition: { ...spring.bouncy, delay },
  };
}
