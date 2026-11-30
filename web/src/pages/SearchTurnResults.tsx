import clsx from 'clsx';
import { ArrowUpRight, Check, ChevronDown, Clock3, Plus, UserRound } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { VideoCover } from '../components/VideoCard';
import type { AgentVideo } from '../types';
import { CoverArt, PlatformGlyph } from '../ui/Cover';
import { spring } from '../ui/motion';
import { PLATFORM, type Platform } from '../ui/platform';
import { Spinner } from '../ui/Spinner';

const PREVIEW_COUNT = 6;
const ORDER: Platform[] = ['bilibili', 'youtube', 'web'];

interface Props {
  turnId: string;
  videos: AgentVideo[];
  /** Results accumulate across turns; this turn shows only what it added, keeping absolute indices. */
  start?: number;
  historic: boolean;
  pending: number | null;
  locked: boolean;
  imported: Record<number, string>;
  library: Map<string, string>;
  keyOf: (url: string) => string | null;
  onImport: (index: number, card: HTMLElement | null, cover?: string) => void;
}

function platformOf(video: AgentVideo): Platform {
  return video.platform === 'youtube' || video.platform === 'bilibili' ? video.platform : 'web';
}

interface CardProps {
  turnId: string;
  video: AgentVideo;
  index: number;
  order: number;
  pending: boolean;
  locked: boolean;
  assetId: string | null;
  onImport: (card: HTMLElement | null, cover?: string) => void;
}

function ResultCard({ turnId, video, index, order, pending, locked, assetId, onImport }: CardProps) {
  const card = useRef<HTMLElement>(null);
  const [cover, setCover] = useState<string | undefined>();
  const platform = platformOf(video);
  return (
    <motion.article
      ref={card} data-result-card={turnId + '-' + index}
      initial={{ opacity: 0, y: 14, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...spring.bouncy, delay: Math.min(order, 8) * 0.045 }}
      className="group flex min-w-0 flex-col overflow-hidden rounded-[18px] bg-card shadow-card ring-1 ring-line transition-shadow duration-300 hover:shadow-lift"
    >
      <a href={video.url} target="_blank" rel="noreferrer" className="relative block aspect-video overflow-hidden bg-paper-2" aria-label={'打开原视频：' + (video.title || '未命名视频')}>
        <VideoCover video={video} onReady={setCover} fallback={<CoverArt seed={video.url} title={video.title || 'V'} />} />
        <span className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-80" />
        <span className="num absolute left-2.5 top-2.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-black/55 px-1.5 text-[11px] font-semibold text-white backdrop-blur-md">{index + 1}</span>
        {video.duration && <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 font-mono text-[10.5px] text-white backdrop-blur-md"><Clock3 size={10} />{video.duration}</span>}
        <span className="absolute bottom-2 left-2.5 flex items-center gap-1 text-[10.5px] font-semibold text-white/85"><PlatformGlyph platform={platform} size={11} />{PLATFORM[platform].short}</span>
      </a>
      <div className="flex min-w-0 flex-1 flex-col p-3">
        <h4 className="line-clamp-2 text-[13px] font-semibold leading-[1.45] text-ink" title={video.title}>{video.title || '未命名视频'}</h4>
        <p className="mt-1 flex min-w-0 items-center gap-1 text-[11.5px] text-ink-3"><UserRound size={11} className="shrink-0" /><span className="truncate">{video.author || '未知作者'}</span></p>
        <div className="mt-auto flex items-center gap-1.5 pt-3">
          {assetId ? (
            <Link to={'/assets/' + encodeURIComponent(assetId)} className="btn btn-sm btn-soft hue-success flex-1">
              <Check size={13} strokeWidth={2.6} />已在知识库 · 打开
            </Link>
          ) : (
            <button type="button" disabled={pending || locked} onClick={() => onImport(card.current, cover)} className="btn btn-sm btn-secondary flex-1">
              {pending ? <Spinner size={13} /> : <Plus size={13} strokeWidth={2.6} />}{pending ? '正在加入…' : '导入知识库'}
            </button>
          )}
          <a href={video.url} target="_blank" rel="noreferrer" aria-label="打开原视频" title="打开原视频" className="btn btn-sm btn-ghost btn-icon"><ArrowUpRight size={14} /></a>
        </div>
      </div>
    </motion.article>
  );
}

export default function SearchTurnResults({ turnId, videos, start = 0, historic, pending, locked, imported, library, keyOf, onImport }: Props) {
  const [expanded, setExpanded] = useState<Set<Platform>>(() => new Set());
  const own = videos.map((video, index) => ({ video, index })).filter(({ index }) => index >= start);
  const groups = ORDER.map((platform) => ({
    platform,
    items: own.filter(({ video }) => platformOf(video) === platform),
  })).filter((group) => group.items.length > 0);
  if (!own.length) return null;

  return (
    <div className="mt-4 space-y-5" aria-label={historic ? '历史搜索结果' : '当前搜索结果'}>
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
        <span className="font-semibold text-ink-2">{start > 0 ? '这次新找到 ' + own.length + ' 个' : '找到 ' + own.length + ' 个视频'}</span>
        {groups.map(({ platform, items }) => (
          <span key={platform} className={clsx('hue-chip', PLATFORM[platform].hue)}><PlatformGlyph platform={platform} size={11} />{PLATFORM[platform].short} {items.length}</span>
        ))}
        {start > 0 && <span className="text-ink-4">· 加上前面的结果共 {videos.length} 个，都还能导入</span>}
        {historic && <span className="text-ink-4">· 历史结果，仍可直接导入</span>}
      </div>
      {groups.map(({ platform, items }) => {
        const open = expanded.has(platform);
        const visible = open ? items : items.slice(0, PREVIEW_COUNT);
        return (
          <section key={platform}>
            <h3 className="mb-2.5 flex items-center gap-2 text-[12.5px] font-semibold text-ink-2">
              <span className={clsx('flex h-6 w-6 items-center justify-center rounded-[8px] hue-soft', PLATFORM[platform].hue)}><PlatformGlyph platform={platform} size={13} className="hue-text" /></span>
              {PLATFORM[platform].label}<span className="font-normal text-ink-4">{items.length}</span>
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              <AnimatePresence initial={false}>
                {visible.map(({ video, index }, order) => {
                  const known = keyOf(video.url);
                  const assetId = imported[index] ?? (known ? library.get(known) ?? null : null);
                  return (
                    <ResultCard
                      key={video.url + '-' + index} turnId={turnId} video={video} index={index} order={order}
                      pending={pending === index} locked={locked} assetId={assetId}
                      onImport={(card, cover) => onImport(index, card, cover)}
                    />
                  );
                })}
              </AnimatePresence>
            </div>
            {items.length > PREVIEW_COUNT && (
              <button
                type="button"
                onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(platform)) next.delete(platform); else next.add(platform); return next; })}
                className="mt-2.5 inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-semibold text-ink-2 ring-1 ring-line transition hover:bg-card hover:text-ink"
              >
                {open ? '收起' : '展开其余 ' + (items.length - PREVIEW_COUNT) + ' 个'}
                <ChevronDown size={13} className={clsx('transition-transform duration-300', open && 'rotate-180')} />
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
