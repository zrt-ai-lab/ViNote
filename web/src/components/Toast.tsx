import clsx from 'clsx';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { spring } from '../ui/motion';
import { setToastHandler, type ToastOptions, type ToastType } from './toastStore';

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
  action?: ToastOptions['action'];
}

const META: Record<ToastType, { icon: typeof Info; hue: string }> = {
  success: { icon: CircleCheck, hue: 'hue-success' },
  error: { icon: CircleAlert, hue: 'hue-danger' },
  info: { icon: Info, hue: 'hue-brand' },
};

let nextId = 0;

export default function Toast() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, number>());

  const remove = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) window.clearTimeout(timer);
    timers.current.delete(id);
    setItems((previous) => previous.filter((item) => item.id !== id));
  }, []);

  const add = useCallback((message: string, type: ToastType, options?: ToastOptions) => {
    const id = nextId++;
    setItems((previous) => [...previous.slice(-2), { id, message, type, action: options?.action }]);
    timers.current.set(id, window.setTimeout(() => remove(id), options?.duration ?? (options?.action ? 6500 : 3200)));
  }, [remove]);

  useEffect(() => {
    const pending = timers.current;
    setToastHandler(add);
    return () => {
      setToastHandler(null);
      pending.forEach((timer) => window.clearTimeout(timer));
      pending.clear();
    };
  }, [add]);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[70px] z-[200] flex flex-col items-center gap-2 px-4 lg:top-5" aria-live="polite">
      <AnimatePresence initial={false}>
        {items.map((item) => {
          const { icon: Icon, hue } = META[item.type];
          return (
            <motion.div
              key={item.id} layout
              initial={{ opacity: 0, y: -22, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: 0.94, transition: { duration: 0.18 } }}
              transition={spring.bouncy}
              role={item.type === 'error' ? 'alert' : 'status'}
              className={clsx('glass-strong pointer-events-auto flex min-h-[46px] max-w-[min(560px,100%)] items-center gap-3 rounded-full py-1.5 pl-3 pr-1.5', hue)}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hue-soft"><Icon size={16} className="hue-text" strokeWidth={2.3} /></span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{item.message}</span>
              {item.action && (
                <button type="button" onClick={() => { item.action?.onClick(); remove(item.id); }} className="btn btn-soft btn-sm shrink-0 rounded-full hue-brand">{item.action.label}</button>
              )}
              <button type="button" onClick={() => remove(item.id)} aria-label="关闭提示" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-3 transition hover:bg-ink/[0.06] hover:text-ink"><X size={13} /></button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
