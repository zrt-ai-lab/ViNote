import clsx from 'clsx';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { rise } from './motion';
import type { HueClass } from './spectrum';

export function Page({ children, className, wide = false }: { children: ReactNode; className?: string; wide?: boolean }) {
  return <div className={clsx('mx-auto w-full px-4 pb-28 pt-6 sm:px-8 lg:px-10 lg:pt-10 xl:px-14', wide ? 'max-w-[1760px]' : 'max-w-[1560px]', className)}>{children}</div>;
}

interface HeaderProps {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  hue?: HueClass;
  className?: string;
}

export function PageHeader({ eyebrow, title, description, actions, hue = 'hue-brand', className }: HeaderProps) {
  return (
    <header className={clsx('flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between', hue, className)}>
      <motion.div {...rise(0)} className="min-w-0">
        {eyebrow && <p className="flex items-center gap-2 text-[12px] font-semibold text-ink-3"><span className="hue-dot" />{eyebrow}</p>}
        <h1 className="title-font mt-3 text-[32px] font-semibold leading-[1.12] text-ink sm:text-[40px]">{title}</h1>
        {description && <p className="mt-3 max-w-2xl text-[14.5px] leading-7 text-ink-2">{description}</p>}
      </motion.div>
      {actions && <motion.div {...rise(0.06)} className="flex flex-wrap items-center gap-2">{actions}</motion.div>}
    </header>
  );
}
