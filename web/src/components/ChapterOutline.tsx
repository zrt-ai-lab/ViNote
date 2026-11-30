import clsx from 'clsx';
import { ListTree, Play } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { Chapter } from '../api/v2';
import { spring } from '../ui/motion';
import { formatClock } from '../ui/time';
import { seekTo } from './AssetPlayer.model';

/** Chapter strip above the transcript: what the video covers, and where. Follows playback. */
export default function ChapterOutline({ chapters, duration, canSeek, fromMindmap }: { chapters: Chapter[]; duration: number; canSeek: boolean; fromMindmap: boolean }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const onTime = (event: Event) => { const ms = Number((event as CustomEvent<number>).detail); if (Number.isFinite(ms)) setNow(ms); };
    window.addEventListener('vinote:time', onTime);
    return () => window.removeEventListener('vinote:time', onTime);
  }, []);
  if (chapters.length < 2) return null;
  const end = Math.max(duration, chapters[chapters.length - 1].end_ms, 1);
  const active = chapters.reduce((found, chapter, index) => (chapter.start_ms <= now ? index : found), 0);
  return (
    <section aria-label="章节速览" className="mb-5 rounded-[22px] bg-card p-4 shadow-card ring-1 ring-line sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="title-font flex items-center gap-2 text-[15px] font-semibold text-ink"><ListTree size={16} className="text-map" />章节速览</h2>
        <span className="text-[11px] text-ink-4">{fromMindmap ? '来自思维导图' : '按时间自动分段 · 生成思维导图后会换成 AI 章节'} · 点击跳到对应位置</span>
      </div>
      <div className="relative mt-3 flex h-2 overflow-hidden rounded-full bg-paper-2" aria-hidden="true">
        {chapters.map((chapter, index) => {
          const next = chapters[index + 1]?.start_ms ?? end;
          return (
            <span key={index} className={clsx('h-full border-r-2 border-card transition-colors last:border-r-0', index === active ? 'bg-map' : index < active ? 'bg-map/40' : 'bg-map/15')}
              style={{ width: Math.max(2, ((next - chapter.start_ms) / end) * 100) + '%' }} />
          );
        })}
      </div>
      <ol className="no-scrollbar mt-3 flex gap-2.5 overflow-x-auto pb-1">
        {chapters.map((chapter, index) => (
          <li key={index} className="w-[220px] shrink-0">
            <button
              type="button" disabled={!canSeek} onClick={() => { seekTo(chapter.start_ms); window.dispatchEvent(new CustomEvent('vinote:time', { detail: chapter.start_ms })); }}
              className={clsx('relative h-full w-full rounded-[14px] p-3 text-left ring-1 transition enabled:hover:-translate-y-0.5 enabled:hover:shadow-card',
                index === active ? 'bg-[color-mix(in_oklab,var(--color-map)_8%,var(--color-card))] ring-[color-mix(in_oklab,var(--color-map)_35%,transparent)]' : 'bg-paper/60 ring-line-2')}
            >
              {index === active && <motion.span layoutId="chapter-pill" transition={spring.snappy} className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-map" />}
              <span className="flex items-center gap-1.5 text-[11px] text-ink-3">
                <span className="num font-semibold text-map">{String(index + 1).padStart(2, '0')}</span>
                <span className="timecode inline-flex items-center gap-1"><Play size={9} fill="currentColor" />{formatClock(chapter.start_ms)}</span>
              </span>
              <span className="mt-1 line-clamp-2 block text-[13px] font-semibold leading-5 text-ink">{chapter.title}</span>
              {chapter.summary && <span className="mt-1 line-clamp-2 block text-[11.5px] leading-5 text-ink-3">{chapter.summary}</span>}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
