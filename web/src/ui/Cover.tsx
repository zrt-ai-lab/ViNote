import clsx from 'clsx';
import { Globe, HardDrive } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { videoCoverSources } from '../api/client';
import type { Asset } from '../api/v2';
import { PLATFORM, type Platform } from './platform';

export function PlatformGlyph({ platform, size = 14, className }: { platform: Platform; size?: number; className?: string }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, className, 'aria-hidden': true };
  if (platform === 'bilibili') return <svg {...common}><path d="M7.5 3.5 10 6.5M16.5 3.5 14 6.5" /><rect x="3" y="6.5" width="18" height="13" rx="3.5" /><path d="M8.5 11.5v2M15.5 11.5v2" /></svg>;
  if (platform === 'youtube') return <svg {...common}><rect x="2.5" y="5.5" width="19" height="13" rx="4" /><path d="m10 9.4 5 2.6-5 2.6z" fill="currentColor" /></svg>;
  if (platform === 'douyin') return <svg {...common}><path d="M14 3.5v11a3.5 3.5 0 1 1-3.5-3.5" /><path d="M14 3.5c.6 2.6 2.4 4.1 5 4.4" /></svg>;
  if (platform === 'upload') return <HardDrive size={size} className={className} aria-hidden="true" />;
  return <Globe size={size} className={className} aria-hidden="true" />;
}

export function PlatformBadge({ platform, className, onDark = false }: { platform: Platform; className?: string; onDark?: boolean }) {
  const meta = PLATFORM[platform];
  return (
    <span className={clsx(meta.hue, onDark ? 'inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md' : 'hue-chip', className)}>
      <PlatformGlyph platform={platform} size={12} />{meta.short}
    </span>
  );
}

const PALETTES: [string, string, string][] = [
  ['#3c8dd8', '#4a6cf0', '#7467e6'],
  ['#7467e6', '#d4608c', '#d8932a'],
  ['#1f9e8a', '#3c8dd8', '#4a6cf0'],
  ['#d8932a', '#d4608c', '#7467e6'],
  ['#4a6cf0', '#1f9e8a', '#d8932a'],
  ['#d4608c', '#7467e6', '#3c8dd8'],
];

function hash(value: string): number {
  let result = 2166136261;
  for (const character of value) {
    result ^= character.codePointAt(0) ?? 0;
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

const PERFORATION = 'repeating-linear-gradient(90deg, rgba(255,255,255,0.5) 0 7px, transparent 7px 16px)';

/** Generated cover for sources without artwork: a spectrum mesh on a film strip. */
export function CoverArt({ seed, title, compact = false, className }: { seed: string; title: string; compact?: boolean; className?: string }) {
  const value = hash(seed || title || 'vinote');
  const [a, b, c] = PALETTES[value % PALETTES.length];
  const glyph = Array.from((title || 'V').replace(/^[\s【[(（《"']+/, ''))[0] ?? 'V';
  const background = 'radial-gradient(120% 90% at ' + (8 + (value % 28)) + '% 0%, ' + a + ' 0%, transparent 56%), '
    + 'radial-gradient(90% 85% at 100% ' + (25 + (value % 45)) + '%, ' + b + ' 0%, transparent 60%), '
    + 'radial-gradient(100% 90% at 28% 112%, ' + c + ' 0%, transparent 62%), '
    + 'linear-gradient(' + (value % 360) + 'deg, #1d2230, #111318)';
  return (
    <div className={clsx('absolute inset-0 overflow-hidden', className)} style={{ background }} aria-hidden="true">
      {!compact && <span className="absolute inset-x-0 top-[6px] h-[5px] opacity-35" style={{ backgroundImage: PERFORATION }} />}
      {!compact && <span className="absolute inset-x-0 bottom-[6px] h-[5px] opacity-35" style={{ backgroundImage: PERFORATION }} />}
      <span className="absolute inset-0 opacity-[0.18] mix-blend-overlay" style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.9) 1px, transparent 1.4px)', backgroundSize: '14px 14px' }} />
      <span className="title-font absolute bottom-[-0.16em] right-[0.08em] select-none font-bold leading-none text-white/[0.16]" style={{ fontSize: compact ? '2.1rem' : 'clamp(4rem, 11vw, 8.5rem)' }}>{glyph}</span>
    </div>
  );
}

interface AssetCoverProps {
  asset: Pick<Asset, 'id' | 'title' | 'source_type' | 'source_uri'>;
  className?: string;
  compact?: boolean;
  children?: ReactNode;
}

/** Real platform artwork when available, generated art otherwise. */
export function AssetCover({ asset, className, compact = false, children }: AssetCoverProps) {
  const sources = useMemo(() => (asset.source_type === 'url' && asset.source_uri ? videoCoverSources({ url: asset.source_uri }) : []), [asset.source_type, asset.source_uri]);
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const source = sources[index];
  return (
    <div className={clsx('relative isolate overflow-hidden bg-[#14171e]', className)}>
      <CoverArt seed={asset.id} title={asset.title} compact={compact} />
      {source && (
        <img
          key={source} src={source} alt="" loading="lazy" draggable={false}
          onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setIndex((current) => current + 1); }}
          className={clsx('absolute inset-0 h-full w-full object-cover transition-[opacity,transform] duration-700 ease-out group-hover:scale-[1.05]', loaded ? 'opacity-100' : 'opacity-0')}
        />
      )}
      {children}
    </div>
  );
}
