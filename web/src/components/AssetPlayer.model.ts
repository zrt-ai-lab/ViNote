import type { Asset } from '../api/v2';

type PlayableAsset = Pick<Asset, 'id' | 'source_type' | 'source_uri'> & { media_path?: string | null };

const MEDIA_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'mp4', 'mov', 'mkv', 'webm']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'mkv', 'webm']);
const BILIBILI_HOSTS = new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com']);
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);

export interface PlatformEmbed {
  src: string;
  title: string;
  kind: 'youtube' | 'bilibili';
}

function parseSafeUrl(value: string | null): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function hostnameMatches(hostname: string, allowed: Set<string>): boolean {
  return allowed.has(hostname.toLowerCase());
}

function pathExtension(value: string | null): string {
  if (!value) return '';
  const path = value.split(/[?#]/, 1)[0] || '';
  const dot = path.lastIndexOf('.');
  return dot >= 0 ? path.slice(dot + 1).toLowerCase() : '';
}

function youtubeEmbed(url: URL): PlatformEmbed | null {
  if (!hostnameMatches(url.hostname, YOUTUBE_HOSTS)) return null;
  const host = url.hostname.toLowerCase();
  let videoId = '';
  if (host === 'youtu.be') {
    videoId = url.pathname.split('/').filter(Boolean)[0] || '';
  } else if (url.pathname === '/watch') {
    videoId = url.searchParams.get('v') || '';
  } else if (/^\/(?:shorts|embed)\/[^/]+/.test(url.pathname)) {
    videoId = url.pathname.split('/')[2] || '';
  }
  if (!/^[A-Za-z0-9_-]{6,}$/.test(videoId)) return null;
  return { src: 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(videoId), title: 'YouTube 视频播放器', kind: 'youtube' };
}

function bilibiliEmbed(url: URL): PlatformEmbed | null {
  if (!hostnameMatches(url.hostname, BILIBILI_HOSTS)) return null;
  const match = url.pathname.match(/^\/video\/(BV[A-Za-z0-9]+|av\d+)(?:\/|$)/i);
  if (!match) return null;
  const identifier = match[1];
  const page = url.searchParams.get('p');
  const pageNumber = page && /^\d+$/.test(page) && Number(page) > 0 ? page : null;
  const parameter = identifier.toLowerCase().startsWith('av')
    ? 'aid=' + encodeURIComponent(identifier.slice(2))
    : 'bvid=' + encodeURIComponent(identifier);
  return {
    src: 'https://player.bilibili.com/player.html?' + parameter + (pageNumber ? '&page=' + pageNumber : ''),
    title: '哔哩哔哩视频播放器',
    kind: 'bilibili',
  };
}

export function platformEmbed(source: string | null): PlatformEmbed | null {
  const url = parseSafeUrl(source);
  if (!url) return null;
  return youtubeEmbed(url) || bilibiliEmbed(url);
}

export function originalSource(source: string | null): string | null {
  return parseSafeUrl(source)?.href || null;
}

/** Original page opened at a moment, for platforms that honour a start time in the URL. */
export function originalAt(source: string | null, milliseconds: number): string | null {
  const url = parseSafeUrl(source);
  if (!url) return null;
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (hostnameMatches(url.hostname, BILIBILI_HOSTS) || hostnameMatches(url.hostname, YOUTUBE_HOSTS)) url.searchParams.set('t', String(seconds));
  return url.href;
}

export function managedMediaSource(asset: PlayableAsset): { src: string; kind: 'audio' | 'video' } | null {
  const local = asset.media_path || (asset.source_type === 'upload' ? asset.source_uri : null);
  if (!local || !MEDIA_EXTENSIONS.has(pathExtension(local))) return null;
  const extension = pathExtension(local);
  return {
    src: '/api/v2/assets/' + encodeURIComponent(asset.id) + '/media',
    kind: VIDEO_EXTENSIONS.has(extension) ? 'video' : 'audio',
  };
}

/** Embeds cannot be scripted cross-origin, so a seek reloads them at the requested second. */
export function embedAt(embed: PlatformEmbed, seconds: number | null): string {
  // Bilibili embeds autoplay with sound unless told otherwise; only a user seek should start playback.
  if (seconds === null) return embed.kind === 'bilibili' ? embed.src + '&autoplay=0' : embed.src;
  if (embed.kind === 'youtube') return embed.src + '?start=' + seconds + '&autoplay=1';
  return embed.src + '&t=' + seconds + '&autoplay=1';
}

export function canSeekAsset(asset: PlayableAsset): boolean {
  return Boolean(managedMediaSource(asset) || (asset.source_type === 'url' && platformEmbed(asset.source_uri)));
}

export function seekTo(milliseconds: number) {
  window.dispatchEvent(new CustomEvent('vinote:seek', { detail: milliseconds }));
}
