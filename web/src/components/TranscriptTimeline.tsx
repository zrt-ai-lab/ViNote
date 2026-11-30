import clsx from 'clsx';
import { Bookmark, BookmarkCheck, Crosshair, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Segment } from '../api/v2';
import { formatClock } from '../ui/time';
import { seekTo } from './AssetPlayer.model';

interface Props {
  segments: Segment[];
  emptyMessage: ReactNode;
  className?: string;
  canSeek?: boolean;
  highlighted?: Set<string>;
  onHighlight?: (segment: Segment) => void;
}

function lineText(segment: Segment): string {
  return segment.edited_text || segment.text;
}

function Marked({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const lower = text.toLocaleLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let index = lower.indexOf(query);
  while (index !== -1 && parts.length < 40) {
    if (index > cursor) parts.push(text.slice(cursor, index));
    parts.push(<mark key={index} className="rounded-[4px] bg-[color-mix(in_oklab,var(--color-cards)_30%,transparent)] px-0.5 text-ink">{text.slice(index, index + query.length)}</mark>);
    cursor = index + query.length;
    index = lower.indexOf(query, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

/** Bounded transcript: the list scrolls inside its card and follows playback when it can. */
export default function TranscriptTimeline({ segments, emptyMessage, className, canSeek = true, highlighted, onHighlight }: Props) {
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLocaleLowerCase();
  const filtered = useMemo(
    () => (needle ? segments.filter((segment) => lineText(segment).toLocaleLowerCase().includes(needle)) : segments),
    [needle, segments],
  );

  useEffect(() => {
    const onTime = (event: Event) => {
      const now = Number((event as CustomEvent<number>).detail);
      if (!Number.isFinite(now)) return;
      let current: Segment | undefined;
      for (const segment of segments) {
        if (segment.start_ms <= now) current = segment; else break;
      }
      if (current) setActiveId(current.id);
    };
    window.addEventListener('vinote:time', onTime);
    return () => window.removeEventListener('vinote:time', onTime);
  }, [segments]);

  useEffect(() => {
    if (!follow || !activeId) return;
    const row = list.current?.querySelector<HTMLElement>('[data-segment="' + activeId + '"]');
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId, follow]);

  const jump = (segment: Segment) => {
    setActiveId(segment.id);
    if (canSeek) seekTo(segment.start_ms);
  };

  return (
    <div className={clsx('flex min-h-0 flex-col', className)}>
      <div className="flex items-center gap-2">
        <label className="relative block min-w-0 flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-4" aria-hidden="true" />
          <input
            value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="在原文里查找…" aria-label="搜索转录原文"
            className="field hue-transcript h-9 rounded-[11px] pl-9 pr-8 text-[13px]"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="清空搜索" className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-paper-2 text-ink-3 hover:text-ink">
              <X size={11} />
            </button>
          )}
        </label>
        {canSeek && (
          <button
            type="button" onClick={() => setFollow((value) => !value)} aria-pressed={follow}
            title={follow ? '跟随播放：开' : '跟随播放：关'}
            className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] transition-colors', follow ? 'bg-[color-mix(in_oklab,var(--color-transcript)_12%,var(--color-card))] text-transcript' : 'bg-paper-2 text-ink-3')}
          >
            <Crosshair size={15} />
          </button>
        )}
      </div>
      <p className="mt-2 px-0.5 text-[11px] text-ink-3">
        {segments.length === 0 ? '暂无原文' : needle ? '匹配 ' + filtered.length + ' / ' + segments.length + ' 句' : '共 ' + segments.length + ' 句' + (canSeek ? ' · 点击任意一句跳到对应画面' : '')}
      </p>
      {filtered.length > 0 ? (
        <div ref={list} aria-label="时间轴原文列表" className="no-scrollbar mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain pb-2 pr-0.5">
          {filtered.map((segment) => {
            const active = segment.id === activeId;
            const saved = highlighted?.has(segment.id);
            return (
              <div
                key={segment.id} data-segment={segment.id}
                className={clsx(
                  'group relative grid grid-cols-[3.4rem_minmax(0,1fr)_auto] items-start gap-2 rounded-[12px] px-2.5 py-2 transition-colors duration-200',
                  active ? 'bg-[color-mix(in_oklab,var(--color-transcript)_10%,var(--color-card))]' : 'hover:bg-ink/[0.035]',
                )}
              >
                {active && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-transcript" />}
                <button type="button" onClick={() => jump(segment)} className={clsx('timecode pt-[3px] text-left text-[11.5px] transition-colors', active ? 'font-semibold text-transcript' : 'text-ink-3 group-hover:text-transcript')}>
                  {formatClock(segment.start_ms)}
                </button>
                <button type="button" onClick={() => jump(segment)} className={clsx('min-w-0 whitespace-pre-wrap break-words text-left text-[13.5px] leading-6', active ? 'text-ink' : 'text-ink-2')}>
                  <Marked text={lineText(segment)} query={needle} />
                </button>
                {onHighlight && (
                  <button
                    type="button" onClick={() => onHighlight(segment)} disabled={saved}
                    aria-label={saved ? '已摘录' : '摘录这一句'} title={saved ? '已摘录' : '摘录这一句'}
                    className={clsx('mt-0.5 flex h-6 w-6 items-center justify-center rounded-[8px] transition', saved ? 'text-cards' : 'text-ink-4 opacity-0 hover:bg-paper-2 hover:text-cards group-hover:opacity-100 focus:opacity-100')}
                  >
                    {saved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-2 flex min-h-32 flex-1 items-center justify-center rounded-[14px] border border-dashed border-line px-4 text-center text-[13px] text-ink-3">
          {segments.length ? '没有匹配的原文片段' : emptyMessage}
        </div>
      )}
    </div>
  );
}
