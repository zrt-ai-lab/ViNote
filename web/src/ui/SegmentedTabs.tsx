import clsx from 'clsx';
import { motion } from 'motion/react';
import type { LucideIcon } from 'lucide-react';
import { spring } from './motion';
import type { HueClass } from './spectrum';

export interface SegmentItem<K extends string> {
  key: K;
  label: string;
  icon?: LucideIcon;
  hue?: HueClass;
  count?: number;
}

interface Props<K extends string> {
  items: SegmentItem<K>[];
  value: K;
  onChange: (key: K) => void;
  layoutId: string;
  size?: 'md' | 'lg';
  className?: string;
  ariaLabel?: string;
}

/** Tabs with a single pill that springs between options. */
export function SegmentedTabs<K extends string>({ items, value, onChange, layoutId, size = 'md', className, ariaLabel }: Props<K>) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={clsx('relative inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-[16px] bg-paper-2/80 p-1 no-scrollbar', 'shadow-[inset_0_0_0_1px_var(--color-line-2)]', className)}>
      {items.map((item) => {
        const active = item.key === value;
        const Icon = item.icon;
        return (
          <button
            key={item.key} type="button" role="tab" aria-selected={active} onClick={() => onChange(item.key)}
            className={clsx('relative flex shrink-0 items-center gap-2 rounded-[12px] font-semibold transition-colors duration-200', size === 'lg' ? 'h-10 px-4 text-[13.5px]' : 'h-8 px-3 text-[12.5px]', item.hue, active ? 'text-ink' : 'text-ink-3 hover:text-ink-2')}
          >
            {active && (
              <motion.span layoutId={layoutId} transition={spring.snappy} className="absolute inset-0 rounded-[12px] bg-card shadow-[0_1px_2px_rgb(18_23_38/0.06),0_8px_18px_-10px_rgb(18_23_38/0.35)]">
                {item.hue && <span className="absolute inset-x-3 -bottom-px h-[2px] rounded-full hue-bg opacity-80" />}
              </motion.span>
            )}
            {Icon && <Icon size={size === 'lg' ? 16 : 14} strokeWidth={2.2} className={clsx('relative', active && item.hue && 'hue-text')} aria-hidden="true" />}
            <span className="relative">{item.label}</span>
            {item.count !== undefined && <span className={clsx('relative rounded-full px-1.5 text-[10.5px] tabular-nums', active ? 'bg-paper-2 text-ink-2' : 'bg-paper-3/60 text-ink-3')}>{item.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
