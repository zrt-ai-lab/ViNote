import clsx from 'clsx';
import { motion } from 'motion/react';
import { useId } from 'react';

const RAYS = [
  { y: 15, color: '#3c8dd8' },
  { y: 24, color: '#7467e6' },
  { y: 32, color: '#d4608c' },
  { y: 40, color: '#d8932a' },
  { y: 49, color: '#1f9e8a' },
];

/** The ViNote mark: one video (the play prism) splitting into five knowledge forms. */
export function LogoMark({ size = 32, className, live = false }: { size?: number; className?: string; live?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={clsx('shrink-0', className)} role="img" aria-label="ViNote">
      <defs>
        <linearGradient id={id + 'bg'} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3a4150" />
          <stop offset="1" stopColor="#111419" />
        </linearGradient>
        <clipPath id={id + 'clip'}><rect x="2" y="2" width="60" height="60" rx="17" /></clipPath>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="17" fill={'url(#' + id + 'bg)'} />
      <g clipPath={'url(#' + id + 'clip)'} strokeLinecap="round" strokeWidth={3.2}>
        {RAYS.map((ray, index) => (
          <motion.path
            key={ray.y} d={'M37 32 L64 ' + ray.y} stroke={ray.color}
            initial={{ pathLength: 0, opacity: 0 }}
            animate={live ? { pathLength: [1, 0.55, 1], opacity: 1 } : { pathLength: 1, opacity: 1 }}
            transition={live
              ? { pathLength: { duration: 2.4, repeat: Infinity, ease: 'easeInOut', delay: index * 0.12 }, opacity: { duration: 0.3 } }
              : { type: 'spring', stiffness: 120, damping: 14, delay: 0.15 + index * 0.07 }}
          />
        ))}
      </g>
      <path d="M19.5 19.8 Q19.5 16.6 22.3 18.2 L37.4 29.2 Q39.8 32 37.4 34.8 L22.3 45.8 Q19.5 47.4 19.5 44.2 Z" fill="#fff" />
      <rect x="2.5" y="2.5" width="59" height="59" rx="16.5" fill="none" stroke="#fff" strokeOpacity={0.09} />
    </svg>
  );
}

/** Mark + wordmark. The wordmark uses the display face so it stays crisp at any size. */
export function Logo({ size = 30, className, tagline = false }: { size?: number; className?: string; tagline?: boolean }) {
  return (
    <span className={clsx('group inline-flex items-center gap-2.5', className)}>
      <span className="transition-transform duration-500 [transition-timing-function:var(--ease-bounce)] group-hover:-rotate-6 group-hover:scale-105">
        <LogoMark size={size} />
      </span>
      <span className="flex flex-col leading-none">
        <span className="title-font font-semibold tracking-[-0.02em] text-ink" style={{ fontSize: size * 0.72 }}>
          Vi<span className="text-spectrum">Note</span>
        </span>
        {tagline && <span className="mt-1 text-[9.5px] font-semibold tracking-[0.22em] text-ink-3">VIDEO TO EVERYTHING</span>}
      </span>
    </span>
  );
}

