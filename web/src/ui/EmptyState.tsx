import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { HueClass } from './spectrum';

interface Props {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  hue?: HueClass;
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, hue = 'hue-brand', className }: Props) {
  return (
    <div className={clsx('relative flex flex-col items-center justify-center px-6 py-14 text-center', hue, className)}>
      <div className="relative mb-6 h-24 w-24">
        <span className="absolute inset-0 rounded-[30px] hue-soft animate-breathe" />
        <span className="absolute inset-[9px] rounded-[24px] border border-dashed" style={{ borderColor: 'color-mix(in oklab, var(--hue) 38%, transparent)' }} />
        <span className="hue-tile absolute inset-[22px] rounded-[18px] animate-float"><Icon size={24} strokeWidth={2} /></span>
      </div>
      <h3 className="text-[15.5px] font-semibold text-ink">{title}</h3>
      {description && <div className="mt-2 max-w-md text-[13.5px] leading-6 text-ink-3">{description}</div>}
      {action && <div className="mt-6 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
