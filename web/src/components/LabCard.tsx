import { QrCode, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { spring } from '../ui/motion';

/** Sidebar follow card for the 翟星人的实验室 WeChat official account. */
export default function LabCard() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog" aria-label="关注翟星人的实验室"
            initial={{ opacity: 0, y: 14, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.94 }}
            transition={spring.bouncy} style={{ transformOrigin: '30% 100%' }}
            className="glass-strong absolute bottom-[calc(100%+10px)] left-0 z-40 w-[244px] rounded-[22px] p-4"
          >
            <button type="button" onClick={() => setOpen(false)} aria-label="关闭" className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full text-ink-3 hover:bg-ink/[0.06]"><X size={13} /></button>
            <div className="flex items-center gap-2.5">
              <img src="/zlab-avatar.jpg" alt="" className="h-9 w-9 rounded-[11px] object-cover ring-1 ring-black/5" />
              <div>
                <p className="text-[13px] font-semibold text-ink">翟星人的实验室</p>
                <p className="text-[11px] text-ink-3">微信公众号</p>
              </div>
            </div>
            <div className="relative mt-3 overflow-hidden rounded-[16px] bg-white p-2.5 ring-1 ring-line">
              <img src="/vx.jpg" alt="翟星人的实验室公众号二维码" className="aspect-square w-full" />
              <span className="pointer-events-none absolute inset-x-2.5 top-2.5 h-[2px] rounded-full bg-gradient-to-r from-transparent via-brand to-transparent opacity-70" style={{ animation: 'qr-scan 2.6s ease-in-out infinite' }} />
            </div>
            <p className="mt-3 text-center text-[11.5px] leading-5 text-ink-2">微信扫码关注，第一时间获取<br />ViNote 更新与 AI 工程实践</p>
          </motion.div>
        )}
      </AnimatePresence>
      <button
        type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}
        className="group flex w-full items-center gap-3 rounded-[14px] px-2.5 py-2 text-left transition-colors hover:bg-ink/[0.04]"
      >
        <img src="/zlab-avatar.jpg" alt="" className="h-8 w-8 shrink-0 rounded-[10px] object-cover ring-1 ring-black/5 transition-transform duration-500 [transition-timing-function:var(--ease-bounce)] group-hover:-rotate-6 group-hover:scale-110" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-semibold text-ink">翟星人的实验室</span>
          <span className="block truncate text-[10.5px] text-ink-3">关注公众号 · 获取更新</span>
        </span>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-paper-2 text-ink-2 transition group-hover:bg-ink group-hover:text-paper"><QrCode size={14} /></span>
      </button>
    </div>
  );
}

