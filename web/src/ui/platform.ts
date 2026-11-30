import type { Asset } from '../api/v2';
import type { HueClass } from './spectrum';

export type Platform = 'bilibili' | 'youtube' | 'douyin' | 'web' | 'upload';

export const PLATFORM: Record<Platform, { label: string; short: string; hue: HueClass }> = {
  bilibili: { label: '哔哩哔哩', short: 'B站', hue: 'hue-bili' },
  youtube: { label: 'YouTube', short: 'YouTube', hue: 'hue-youtube' },
  douyin: { label: '抖音', short: '抖音', hue: 'hue-ink' },
  web: { label: '网页视频', short: '网页', hue: 'hue-brand' },
  upload: { label: '本地文件', short: '本地', hue: 'hue-ink' },
};

export function platformFromUrl(value?: string | null): Platform | null {
  if (!value) return null;
  try {
    const host = new URL(value.startsWith('//') ? 'https:' + value : value).hostname.toLowerCase();
    if (host === 'b23.tv' || host === 'bilibili.com' || host.endsWith('.bilibili.com')) return 'bilibili';
    if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'youtube';
    if (host === 'douyin.com' || host.endsWith('.douyin.com') || host.endsWith('iesdouyin.com')) return 'douyin';
    return 'web';
  } catch {
    return null;
  }
}

export function platformOfAsset(asset: Pick<Asset, 'source_type' | 'source_uri' | 'platform'>): Platform {
  if (asset.source_type !== 'url') return 'upload';
  if (asset.platform === 'bilibili' || asset.platform === 'youtube' || asset.platform === 'douyin') return asset.platform;
  return platformFromUrl(asset.source_uri) ?? 'web';
}

