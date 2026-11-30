import { Highlighter, Play, Search, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteHighlight, listAllHighlights, type HighlightRow } from '../api/v2';
import { EmptyState } from '../ui/EmptyState';
import { spring } from '../ui/motion';
import { PlatformBadge } from '../ui/Cover';
import { platformOfAsset } from '../ui/platform';
import { formatClock, formatDay } from '../ui/time';
import { splitTitle } from '../ui/title';
import { toast } from './toastStore';

/** Every highlight across the library, grouped by video, searchable, one click back to the moment. */
export default function HighlightsBoard() {
  const [rows, setRows] = useState<HighlightRow[] | null>(null);
  const [query, setQuery] = useState('');
  const [needle, setNeedle] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => setNeedle(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let live = true;
    listAllHighlights(needle).then((data) => { if (live) setRows(data); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [needle]);

  const groups = useMemo(() => {
    const map = new Map<string, HighlightRow[]>();
    (rows ?? []).forEach((row) => map.set(row.asset_id, [...(map.get(row.asset_id) ?? []), row]));
    return [...map.values()];
  }, [rows]);

  const remove = async (row: HighlightRow) => {
    setRows((current) => current?.filter((item) => item.id !== row.id) ?? current);
    try { await deleteHighlight(row.id); } catch (err) { toast(err instanceof Error ? err.message : '删除失败', 'error'); listAllHighlights(needle).then(setRows).catch(() => undefined); }
  };

  return (
    <section className="mt-6" aria-label="我的摘录">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12.5px] text-ink-3">在视频原文里点「摘录」收下的句子都在这里，按视频归组，点时间就回到那一刻。</p>
        <label className="relative w-full sm:w-[280px]">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-4" aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索摘录、笔记或视频标题…" aria-label="搜索摘录" className="field hue-transcript h-10 pl-9 pr-8 text-[13px]" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="清空搜索" className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-paper-2 text-ink-3"><X size={11} /></button>}
        </label>
      </div>
      {rows === null ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((index) => <div key={index} className="skeleton h-40 rounded-[20px]" />)}</div>
      ) : rows.length === 0 ? (
        <div className="mt-4 rounded-[22px] border border-dashed border-line bg-card/40">
          <EmptyState icon={Highlighter} hue="hue-transcript" title={needle ? '没有匹配的摘录' : '还没有摘录'}
            description={needle ? '换个关键词试试。' : '打开任意视频的概览页，在时间轴原文里点句子右侧的「摘录」，就会收进这里。'} />
        </div>
      ) : (
        <div className="mt-4 columns-1 gap-4 md:columns-2 2xl:columns-3">
          {groups.map((items) => {
            const first = items[0];
            return (
              <motion.article key={first.asset_id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft}
                className="mb-4 break-inside-avoid rounded-[20px] bg-card p-4 shadow-card ring-1 ring-line">
                <Link to={'/assets/' + encodeURIComponent(first.asset_id)} title={first.asset_title} className="flex items-start gap-2 text-[13px] font-semibold leading-5 text-ink hover:text-brand">
                  <PlatformBadge className="shrink-0 whitespace-nowrap" platform={platformOfAsset({ source_type: first.source_type, source_uri: first.source_uri, platform: first.platform })} />
                  <span className="min-w-0">
                    <span className="line-clamp-2">{splitTitle(first.asset_title).main}</span>
                    {splitTitle(first.asset_title).course && <span className="mt-0.5 block truncate text-[11px] font-normal text-ink-4">{splitTitle(first.asset_title).course}</span>}
                  </span>
                </Link>
                <ul className="mt-3 space-y-2">
                  <AnimatePresence initial={false}>
                    {items.map((row) => (
                      <motion.li key={row.id} layout exit={{ opacity: 0, height: 0 }} className="group/hl relative rounded-[12px] border-l-[3px] border-transcript/60 bg-paper/60 py-2 pl-3 pr-8">
                        <p className="text-[13px] leading-6 text-ink-2">{row.text_snapshot}</p>
                        {row.user_note && <p className="mt-1 text-[12px] leading-5 text-ink-3">笔记：{row.user_note}</p>}
                        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-ink-4">
                          <Link to={'/assets/' + encodeURIComponent(row.asset_id) + '?t=' + row.start_ms} className="timecode inline-flex items-center gap-1 rounded-full bg-card px-2 py-0.5 text-ink-3 ring-1 ring-line-2 hover:text-transcript">
                            <Play size={9} fill="currentColor" />{formatClock(row.start_ms)}
                          </Link>
                          <span>{formatDay(row.created_at)}</span>
                        </div>
                        <button type="button" onClick={() => void remove(row)} aria-label="删除这条摘录" title="删除"
                          className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-[7px] text-ink-4 opacity-0 transition hover:bg-[color-mix(in_oklab,var(--color-danger)_12%,transparent)] hover:text-danger focus:opacity-100 group-hover/hl:opacity-100">
                          <Trash2 size={12} />
                        </button>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              </motion.article>
            );
          })}
        </div>
      )}
    </section>
  );
}
