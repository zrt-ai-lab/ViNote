import { useState, type ReactNode } from 'react';
import { videoCoverSources } from '../api/client';
import type { AgentVideo } from '../types';

function CoverSequence({ sources, fallback, onReady }: { sources: string[]; fallback: ReactNode; onReady?: (src: string) => void }) {
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const src = sources[index];
  if (!src) return <>{fallback}</>;
  return (
    <>
      {!loaded && fallback}
      <img
        key={src} src={src} alt="" loading="lazy" draggable={false}
        onLoad={() => { setLoaded(true); onReady?.(src); }}
        onError={() => { setLoaded(false); setIndex(index + 1); }}
        className={'absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-700 ease-out group-hover:scale-[1.04] ' + (loaded ? 'opacity-100' : 'opacity-0')}
      />
    </>
  );
}

/** Real platform artwork through the image proxy, falling back to the given placeholder. */
export function VideoCover({ video, fallback, onReady }: { video: AgentVideo; fallback?: ReactNode; onReady?: (src: string) => void }) {
  const sources = videoCoverSources(video);
  return (
    <CoverSequence
      key={JSON.stringify(sources)} sources={sources} onReady={onReady}
      fallback={fallback ?? <span className="absolute inset-0 flex items-center justify-center bg-paper-2 text-[11px] text-ink-3">暂无封面</span>}
    />
  );
}

export default function VideoCard({ video }: { video: AgentVideo }) {
  return (
    <div className="group relative aspect-video overflow-hidden rounded-[14px] bg-paper-2">
      <VideoCover video={video} />
      {video.duration && <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-white">{video.duration}</span>}
    </div>
  );
}
