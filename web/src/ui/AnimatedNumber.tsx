import { motion, useSpring, useTransform } from 'motion/react';
import { useEffect } from 'react';

/** Counts up with a soft spring whenever the value changes. */
export function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const spring = useSpring(0, { stiffness: 70, damping: 18, mass: 0.9 });
  const text = useTransform(spring, (current) => Math.round(current).toLocaleString('zh-CN'));
  useEffect(() => { spring.set(value); }, [spring, value]);
  return <motion.span className={className}>{text}</motion.span>;
}
