import clsx from 'clsx';
import { ArrowUpRight, GripHorizontal, Maximize2, Minimize2, Play, X } from 'lucide-react';
import { AnimatePresence, motion, useDragControls } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { Asset } from '../api/v2';
import { formatClock } from '../ui/time';
import AssetPlayer from './AssetPlayer';
import { canSeekAsset, originalAt } from './AssetPlayer.model';

type Props = { asset: Pick<Asset, 'id' | 'title' | 'source_type' | 'source_uri'>; enabled: boolean };

/**
 * Picture-in-picture preview for tabs without the main player: any seekTo()
 * (mindmap nodes, card timecodes, chat citations) opens it at that moment.
 */
export default function FloatingPlayer({ asset, enabled }: Props) {
  const [at, setAt] = useState<number | null>(null);
  const [session, setSession] = useState(0);
  const [large, setLarge] = useState(false);
  const bounds = useRef<HTMLDivElement>(null);
  const drag = useDragControls();
  const playable = canSeekAsset(asset);
  const original = at === null ? null : originalAt(asset.source_uri, at);

  useEffect(() => {
    if (!enabled) return undefined;
    const onSeek = (event: Event) => {
      const ms = Number((event as CustomEvent<number>).detail);
      if (!Number.isFinite(ms) || ms < 0) return;
      setAt((current) => {
        // A fresh window starts at the requested moment; an open one is seeked by the inner player.
        if (current === null) setSession((value) => value + 1);
        return ms;
      });
    };
    window.addEventListener('vinote:seek', onSeek);
    return () => window.removeEventListener('vinote:seek', onSeek);
  }, [enabled]);

  return (
    <div ref={bounds} className="pointer-events-none fixed inset-3 z-[60]">
      <AnimatePresence>
        {enabled && at !== null && (
          <motion.div
            key={session} drag dragControls={drag} dragListener={false} dragMomentum={false} dragConstraints={bounds} dragElastic={0.04}
            initial={{ opacity: 0, y: 30, scale: 0.92 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 24, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            className={clsx('pointer-events-auto absolute bottom-20 right-2 overflow-hidden rounded-[18px] bg-[#111318] shadow-float ring-1 ring-black/20 transition-[width] duration-300', large ? 'w-[min(640px,calc(100vw-48px))]' : 'w-[min(380px,calc(100vw-48px))]')}
            role="dialog" aria-label="小窗预览"
          >
            <div onPointerDown={(event) => drag.start(event)} className="flex cursor-grab items-center gap-2 px-3 py-2 text-white/85 active:cursor-grabbing">
              <GripHorizontal size={13} className="shrink-0 text-white/35" />
              <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold">{asset.title}</span>
              <span className="timecode shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10.5px]">{formatClock(at)}</span>
              <button type="button" onClick={() => setLarge((value) => !value)} aria-label={large ? '缩小小窗' : '放大小窗'} className="flex h-6 w-6 items-center justify-center rounded-full transition hover:bg-white/15">{large ? <Minimize2 size={12} /> : <Maximize2 size={12} />}</button>
              <button type="button" onClick={() => setAt(null)} aria-label="关闭小窗" className="flex h-6 w-6 items-center justify-center rounded-full transition hover:bg-white/15"><X size={13} /></button>
            </div>
            {playable ? (
              <div className="[&_iframe]:aspect-video [&_iframe]:w-full [&_video]:aspect-video [&_video]:w-full [&_audio]:w-full [&_audio]:px-3 [&_audio]:pb-3">
                <AssetPlayer asset={asset} startMs={at} className="block w-full" linkClassName="hidden" />
              </div>
            ) : (
              <div className="flex aspect-video flex-col items-center justify-center gap-2 px-6 text-center text-white/70">
                <Play size={22} className="text-white/40" />
                <p className="text-[12px]">这个来源不能在站内播放，去原视频的 {formatClock(at)} 处看。</p>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-white/10 px-3 py-2">
              <span className="text-[11px] text-white/50">小窗只是预览，完整内容建议看原视频</span>
              {original && (
                <a href={original} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:bg-white/90">
                  去原视频 {formatClock(at)}<ArrowUpRight size={11} />
                </a>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

