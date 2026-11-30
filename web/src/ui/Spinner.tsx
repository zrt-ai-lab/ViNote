import clsx from 'clsx';
import { motion } from 'motion/react';
import { useId, type ReactNode } from 'react';
import { spring } from './motion';

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={clsx('shrink-0 animate-spin', className)} aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

interface RingProps { value: number | null | undefined; size?: number; stroke?: number; className?: string; children?: ReactNode; track?: string }

/** Spectrum progress ring. A null value spins as an indeterminate arc. */
export function ProgressRing({ value, size = 64, stroke = 6, className, children, track = 'rgb(18 23 38 / 0.08)' }: RingProps) {
  const gradientId = 'ring' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const indeterminate = value === null || value === undefined;
  const ratio = indeterminate ? 0.26 : Math.max(0, Math.min(100, value)) / 100;
  return (
    <div className={clsx('relative inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size }}>
      <div className={clsx('absolute inset-0', indeterminate && 'animate-spin')} style={{ animationDuration: '1.4s' }}>
        <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#3c8dd8" />
              <stop offset="55%" stopColor="#7467e6" />
              <stop offset="100%" stopColor="#d4608c" />
            </linearGradient>
          </defs>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={track} strokeWidth={stroke} />
          <motion.circle
            cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={'url(#' + gradientId + ')'} strokeWidth={stroke}
            strokeLinecap="round" strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }} animate={{ strokeDashoffset: circumference * (1 - ratio) }} transition={spring.gentle}
          />
        </svg>
      </div>
      <div className="relative flex items-center justify-center">{children}</div>
    </div>
  );
}

/** Small equaliser used as a "live" indicator for transcription and streaming. */
export function LiveBars({ className, bars = 4 }: { className?: string; bars?: number }) {
  return (
    <span className={clsx('inline-flex h-3.5 items-end gap-[2px]', className)} aria-hidden="true">
      {Array.from({ length: bars }, (_, index) => (
        <span key={index} className="w-[3px] origin-bottom rounded-full bg-current" style={{ height: '100%', animation: 'eq 0.9s ease-in-out infinite', animationDelay: (index * 0.13) + 's' }} />
      ))}
    </span>
  );
}
