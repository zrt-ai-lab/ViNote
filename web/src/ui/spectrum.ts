import { Activity, BookOpenText, Compass, Download, House, Layers3, LibraryBig, MessageCircle, Network, ScrollText, Settings, type LucideIcon } from 'lucide-react';

/** Each knowledge form owns one hue. Classes map to --hue in index.css. */
export type HueClass = 'hue-brand' | 'hue-transcript' | 'hue-chat' | 'hue-cards' | 'hue-map' | 'hue-export' | 'hue-search' | 'hue-ink' | 'hue-success' | 'hue-danger' | 'hue-warning' | 'hue-live' | 'hue-bili' | 'hue-youtube';

export const HEX: Record<string, string> = {
  brand: '#2f5fe3', transcript: '#3c8dd8', chat: '#7467e6', cards: '#d8932a', map: '#1f9e8a', export: '#d4608c', search: '#4a6cf0',
};

export type AssetView = 'overview' | 'chat' | 'cards' | 'mindmap' | 'export';

export interface Feature {
  key: AssetView;
  label: string;
  short: string;
  hue: HueClass;
  hex: string;
  icon: LucideIcon;
  description: string;
}

export const ASSET_FEATURES: Feature[] = [
  { key: 'overview', label: '概览', short: '概览', hue: 'hue-transcript', hex: HEX.transcript, icon: ScrollText, description: '播放器与带时间轴的原文，点任意一句跳到对应画面' },
  { key: 'chat', label: '视频对话', short: '对话', hue: 'hue-chat', hex: HEX.chat, icon: MessageCircle, description: '向这条视频提问，回答带可回放的时间点引用' },
  { key: 'cards', label: '知识卡片', short: '卡片', hue: 'hue-cards', hex: HEX.cards, icon: Layers3, description: '翻转复习、标记掌握程度，导出小红书风格图片' },
  { key: 'mindmap', label: '思维导图', short: '导图', hue: 'hue-map', hex: HEX.map, icon: Network, description: '把整条视频提炼成可展开、可回查的知识树' },
  { key: 'export', label: '导出', short: '导出', hue: 'hue-export', hex: HEX.export, icon: Download, description: 'Markdown、字幕、JSON、导图大纲与卡片表格' },
];

export function featureOf(view: AssetView): Feature {
  return ASSET_FEATURES.find((item) => item.key === view) ?? ASSET_FEATURES[0];
}

export interface NavItem { to: string; label: string; icon: LucideIcon; hue: HueClass; match: (path: string) => boolean }

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '工作台', icon: House, hue: 'hue-brand', match: (path) => path === '/' },
  { to: '/library', label: '视频知识库', icon: LibraryBig, hue: 'hue-transcript', match: (path) => path.startsWith('/library') || path.startsWith('/assets') },
  { to: '/knowledge', label: '知识问答', icon: BookOpenText, hue: 'hue-chat', match: (path) => path.startsWith('/knowledge') },
  { to: '/search', label: '发现视频', icon: Compass, hue: 'hue-search', match: (path) => path.startsWith('/search') },
  { to: '/settings', label: '设置', icon: Settings, hue: 'hue-ink', match: (path) => path.startsWith('/settings') },
];

export const OverviewIcon = Activity;
