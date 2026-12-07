import { useEffect, useRef, useState } from 'react';
import type { Asset } from '../api/v2';
import { embedAt, managedMediaSource, originalSource, platformEmbed } from './AssetPlayer.model';

export interface AssetPlayerProps {
  asset: Pick<Asset, 'id' | 'source_type' | 'source_uri' | 'media_path'>;
  className?: string;
  fallback?: string;
  linkClassName?: string;
  /** Start (and autoplay) here on mount. */
  startMs?: number | null;
}

export default function AssetPlayer({ asset, className, fallback, linkClassName, startMs = null }: AssetPlayerProps) {
  const media = managedMediaSource(asset);
  const embed = !media && asset.source_type === 'url' ? platformEmbed(asset.source_uri) : null;
  const element = useRef<HTMLMediaElement | null>(null);
  const [startAt, setStartAt] = useState<number | null>(startMs === null ? null : Math.floor(startMs / 1000));
  const initial = useRef(startMs);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const onSeek = (event: Event) => {
      const milliseconds = Number((event as CustomEvent<number>).detail);
      if (!Number.isFinite(milliseconds) || milliseconds < 0) return;
      const target = element.current;
      if (target) {
        target.currentTime = milliseconds / 1000;
        void target.play().catch(() => undefined);
        return;
      }
      setStartAt(Math.floor(milliseconds / 1000));
      setReload((value) => value + 1);
    };
    window.addEventListener('vinote:seek', onSeek);
    return () => window.removeEventListener('vinote:seek', onSeek);
  }, []);

  if (media) {
    const props = {
      className, controls: true, preload: 'metadata',
      autoPlay: startMs !== null,
      onLoadedMetadata: (event: { currentTarget: HTMLMediaElement }) => {
        if (initial.current === null) return;
        event.currentTarget.currentTime = initial.current / 1000;
        initial.current = null;
        void event.currentTarget.play().catch(() => undefined);
      },
      onTimeUpdate: (event: { currentTarget: HTMLMediaElement }) => {
        window.dispatchEvent(new CustomEvent('vinote:time', { detail: event.currentTarget.currentTime * 1000 }));
      },
    };
    return media.kind === 'video'
      ? <video {...props} ref={(node) => { element.current = node; }} src={media.src} aria-label={asset.source_type + '视频'} />
      : <audio {...props} ref={(node) => { element.current = node; }} src={media.src} aria-label={asset.source_type + '音频'} />;
  }

  if (embed) {
    const original = originalSource(asset.source_uri);
    return <>
      <iframe key={reload} className={className} src={embedAt(embed, startAt)} title={embed.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      {original && <a href={original} target="_blank" rel="noreferrer" className={linkClassName}>打开原站观看</a>}
    </>;
  }

  const original = asset.source_type === 'url' ? originalSource(asset.source_uri) : null;
  if (original) {
    return <a className={linkClassName ?? className} href={original} target="_blank" rel="noreferrer">打开原站观看</a>;
  }

  return fallback ? <p className="text-sm text-ink-3">{fallback}</p> : null;
}
