import clsx from 'clsx';
import { CheckSquare, ExternalLink, ListVideo, Loader2, Square, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { LinkPreview } from '../api/v2';
import { spring } from '../ui/motion';
import { formatDuration } from '../ui/time';

type Props = { preview: LinkPreview | null; busy: boolean; onClose: () => void; onImport: (items: { url: string; title: string }[]) => void };

/** Pick which parts of a course to import; parts already in the library are shown as done. */
export default function SeriesPicker({ preview, busy, onClose, onImport }: Props) {
  const fresh = useMemo(() => preview?.items.filter((item) => !item.exists) ?? [], [preview]);
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const selected = picked ?? new Set(fresh.slice(0, 5).map((item) => item.index));
  const toggle = (index: number) => setPicked(() => { const next = new Set(selected); if (next.has(index)) next.delete(index); else next.add(index); return next; });
  const totalMs = (preview?.items ?? []).filter((item) => selected.has(item.index)).reduce((sum, item) => sum + item.duration_ms, 0);

  return (
    <AnimatePresence>
      {preview && (
        <motion.div className="fixed inset-0 z-[80] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-[#111318]/45 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
          <motion.div role="dialog" aria-modal="true" aria-labelledby="series-heading"
            initial={{ y: 24, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 16, opacity: 0 }} transition={spring.bouncy}
            className="relative flex max-h-[86dvh] w-[min(720px,100%)] flex-col overflow-hidden rounded-[26px] bg-card shadow-float ring-1 ring-line">
            <header className="flex items-start justify-between gap-3 border-b border-line/70 px-6 py-5">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-transcript"><ListVideo size={13} />这是一套 {preview.items.length} 集的课程</p>
                <h2 id="series-heading" className="title-font mt-1 line-clamp-2 text-[18px] font-semibold leading-7 text-ink">{preview.title}</h2>
                <p className="mt-1 text-[12px] text-ink-3">勾选要导入的集，每集会单独转录并生成卡片和导图。已经在库里的集不会重复导入。</p>
              </div>
              <button type="button" onClick={onClose} aria-label="关闭" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-3 transition hover:bg-paper-2 hover:text-ink"><X size={16} /></button>
            </header>
            <div className="flex flex-wrap items-center gap-2 border-b border-line/70 px-6 py-2.5 text-[12px]">
              <button type="button" onClick={() => setPicked(new Set(fresh.map((item) => item.index)))} className="rounded-[9px] px-2 py-1 font-semibold text-ink-2 hover:bg-paper-2">全选未导入（{fresh.length}）</button>
              <button type="button" onClick={() => setPicked(new Set(fresh.slice(0, 10).map((item) => item.index)))} className="rounded-[9px] px-2 py-1 font-semibold text-ink-2 hover:bg-paper-2">前 10 集</button>
              <button type="button" onClick={() => setPicked(new Set())} className="rounded-[9px] px-2 py-1 font-semibold text-ink-3 hover:bg-paper-2">清空</button>
              <span className="ml-auto tabular-nums text-ink-3">已选 {selected.size} 集{totalMs ? ' · 共 ' + formatDuration(totalMs) : ''}</span>
            </div>
            <ol className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {preview.items.map((item) => {
                const checked = selected.has(item.index);
                return (
                  <li key={item.index}>
                    {item.exists ? (
                      <div className="flex items-center gap-3 rounded-[12px] px-3 py-2 text-[13px] text-ink-4">
                        <span className="num w-8 shrink-0 text-right text-[11.5px]">P{item.index}</span>
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        {item.asset_id && <Link to={'/assets/' + encodeURIComponent(item.asset_id)} onClick={onClose} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_oklab,var(--color-success)_12%,transparent)] px-2 py-0.5 text-[11px] font-semibold text-success">已导入<ExternalLink size={10} /></Link>}
                      </div>
                    ) : (
                      <button type="button" onClick={() => toggle(item.index)} aria-pressed={checked}
                        className={clsx('flex w-full items-center gap-3 rounded-[12px] px-3 py-2 text-left text-[13px] transition', checked ? 'bg-[color-mix(in_oklab,var(--color-brand)_7%,transparent)] text-ink' : 'text-ink-2 hover:bg-paper-2')}>
                        <span className="num w-8 shrink-0 text-right text-[11.5px] text-ink-4">P{item.index}</span>
                        {checked ? <CheckSquare size={16} className="shrink-0 text-brand" /> : <Square size={16} className="shrink-0 text-ink-4" />}
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        {item.duration_ms > 0 && <span className="timecode shrink-0 text-[11px] text-ink-4">{formatDuration(item.duration_ms)}</span>}
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
            <footer className="flex items-center justify-between gap-3 border-t border-line/70 px-6 py-4">
              <p className="text-[11.5px] text-ink-3">导入后在「后台任务」里看每一集的转录进度。</p>
              <div className="flex gap-2">
                <button type="button" onClick={onClose} className="btn btn-ghost btn-md">取消</button>
                <button type="button" disabled={!selected.size || busy}
                  onClick={() => onImport(preview.items.filter((item) => selected.has(item.index)).map((item) => ({ url: item.url, title: preview.title.slice(0, 120) + ' · P' + item.index + ' ' + item.title })))}
                  className="btn btn-primary btn-md disabled:opacity-50">
                  {busy && <Loader2 size={15} className="animate-spin" />}导入 {selected.size} 集
                </button>
              </div>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
