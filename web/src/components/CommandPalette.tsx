import clsx from 'clsx';
import { ArrowRight, BookOpenText, CornerDownLeft, FilePlus2, LibraryBig, Search, Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createSearchSessionId, getSearchSessionUrl } from '../pages/searchAgentSession';
import type { Asset } from '../api/v2';
import { AssetCover, PlatformGlyph } from '../ui/Cover';
import { PLATFORM, platformOfAsset } from '../ui/platform';
import { spring } from '../ui/motion';
import { ASSET_FEATURES, NAV_ITEMS } from '../ui/spectrum';
import { useAssets } from '../ui/useAssets';

type Kind = 'nav' | 'asset' | 'view' | 'ask' | 'import';

interface Entry {
  id: string;
  kind: Kind;
  label: string;
  hint?: string;
  icon?: typeof Search;
  hue: string;
  to: string;
  query?: string;
  asset?: Pick<Asset, 'id' | 'title' | 'source_type' | 'source_uri'>;
  view?: string;
  keywords: string;
}

export default function CommandPalette() {
  const navigate = useNavigate();
  const { assets } = useAssets();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const close = useCallback(() => { setOpen(false); setQuery(''); setCursor(0); }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => { if (value) setQuery(''); return !value; });
      } else if (event.key === 'Escape') {
        setOpen((value) => { if (value) setQuery(''); return false; });
      }
    };
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ query?: string }>).detail;
      setQuery(detail?.query ?? '');
      setCursor(0);
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('vinote:open-palette', onOpen as EventListener);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('vinote:open-palette', onOpen as EventListener); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => input.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  const entries = useMemo<Entry[]>(() => {
    const term = query.trim();
    const lower = term.toLocaleLowerCase();
    const nav = NAV_ITEMS.map<Entry>((item) => ({
      id: 'nav-' + item.to, kind: 'nav', label: item.label, hint: '页面', icon: item.icon, hue: item.hue, to: item.to, keywords: item.label + ' ' + item.to,
    }));
    const views = term
      ? ASSET_FEATURES.map<Entry>((feature) => ({
        id: 'view-' + feature.key, kind: 'view', label: feature.label, hint: '视图筛选', icon: feature.icon, hue: feature.hue,
        to: feature.key === 'overview' ? '/library' : '/library?view=' + feature.key, keywords: feature.label + ' ' + feature.description, view: feature.key,
      }))
      : [];
    const assetEntries = (term || assets.length ? assets : []).slice(0, term ? 40 : 6).map<Entry>((asset) => ({
      id: 'asset-' + asset.id, kind: 'asset', label: asset.title,
      hint: asset.source_type === 'url' ? PLATFORM[platformOfAsset(asset)].label : '本地文件',
      hue: PLATFORM[platformOfAsset(asset)].hue, to: '/assets/' + encodeURIComponent(asset.id),
      asset: { id: asset.id, title: asset.title, source_type: asset.source_type, source_uri: asset.source_uri },
      keywords: asset.title + ' ' + (asset.source_uri || ''),
    }));
    const ask: Entry[] = term ? [{
      id: 'kb', kind: 'nav', label: '在知识库里检索「' + term + '」', hint: '跨视频原文', icon: BookOpenText, hue: 'hue-chat',
      to: '/knowledge?mode=search&q=' + encodeURIComponent(term), keywords: '知识 检索 ' + term,
    }, {
      id: 'ask', kind: 'ask', label: '发现视频「' + term + '」', hint: '在 YouTube / B 站找视频', icon: Sparkles, hue: 'hue-search',
      to: getSearchSessionUrl(createSearchSessionId(), term), query: term, keywords: '发现 搜索 视频 ' + term,
    }] : [];
    const importEntry: Entry = { id: 'import', kind: 'import', label: '导入视频或文件', hint: '工作台', icon: FilePlus2, hue: 'hue-brand', to: '/#import', keywords: '导入 新建 上传 import' };

    const pool = term
      ? [...(lower ? nav.filter((item) => item.keywords.toLocaleLowerCase().includes(lower)) : []), ...views.filter((item) => item.keywords.toLocaleLowerCase().includes(lower)), ...assetEntries.filter((item) => item.keywords.toLocaleLowerCase().includes(lower)), ...ask]
      : [...nav, importEntry, ...assetEntries];
    return pool.slice(0, 30);
  }, [assets, query]);

  useEffect(() => {
    const element = list.current?.querySelector<HTMLElement>('[data-active="true"]');
    element?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const run = useCallback((entry: Entry | undefined) => {
    if (!entry) return;
    close();
    if (entry.kind === 'import') {
      navigate('/');
      window.setTimeout(() => document.getElementById('import')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
      return;
    }
    navigate(entry.to);
  }, [close, navigate]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[12vh]"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
        >
          <div className="absolute inset-0 bg-ink/25 backdrop-blur-[6px]" onClick={close} aria-hidden="true" />
          <motion.div
            role="dialog" aria-modal="true" aria-label="搜索或跳转"
            initial={{ opacity: 0, y: -18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={spring.snappy}
            className="glass-strong relative w-full max-w-[680px] overflow-hidden rounded-[24px]"
          >
            <div className="spectrum-bar absolute inset-x-0 top-0" />
            <div className="flex items-center gap-3 border-b border-line-2/80 px-5 py-4">
              <Search size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
              <input
                ref={input} value={query} onChange={(event) => { setQuery(event.target.value); setCursor(0); }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') { event.preventDefault(); setCursor((value) => Math.min(entries.length - 1, value + 1)); }
                  else if (event.key === 'ArrowUp') { event.preventDefault(); setCursor((value) => Math.max(0, value - 1)); }
                  else if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); run(entries[cursor]); }
                  else if (event.key === 'Tab') { event.preventDefault(); setCursor((value) => (value + 1) % Math.max(1, entries.length)); }
                }}
                placeholder="搜索资产、页面，或检索知识库、发现新视频…"
                aria-label="搜索或跳转"
                className="min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-4"
              />
              <span className="kbd shrink-0">ESC</span>
            </div>
            <div ref={list} className="no-scrollbar max-h-[54vh] overflow-y-auto p-2">
              {entries.length === 0 && (
                <div className="px-4 py-10 text-center">
                  <p className="text-[13.5px] text-ink-2">没有匹配的结果</p>
                  <button type="button" onClick={() => setQuery('')} className="mt-3 text-[12.5px] font-semibold text-brand">清空关键词</button>
                </div>
              )}
              {entries.map((entry, index) => {
                const Icon = entry.icon;
                const active = index === cursor;
                return (
                  <button
                    key={entry.id} type="button" data-active={active}
                    onMouseMove={() => setCursor(index)} onClick={() => run(entry)}
                    className={clsx('group relative flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors', entry.hue)}
                  >
                    {active && <motion.span layoutId="palette-row" transition={spring.snappy} className="absolute inset-0 rounded-[14px] bg-ink/[0.055]" />}
                    {entry.asset
                      ? <AssetCover asset={entry.asset} compact className="relative h-9 w-14 shrink-0 rounded-[8px] ring-1 ring-black/10" />
                      : <span className={clsx('relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]', active ? 'hue-tile' : 'bg-paper-2/70 text-ink-3')}>
                        {entry.kind === 'asset' ? <PlatformGlyph platform="web" size={15} /> : Icon ? <Icon size={16} strokeWidth={2.1} aria-hidden="true" /> : <Search size={16} />}
                      </span>}
                    <span className="relative min-w-0 flex-1">
                      <span className={clsx('block truncate text-[13.5px]', active ? 'font-semibold text-ink' : 'text-ink-2')}>{entry.label}</span>
                      {entry.hint && <span className="mt-0.5 block truncate text-[11px] text-ink-3">{entry.hint}</span>}
                    </span>
                    {active && <CornerDownLeft size={14} className="relative shrink-0 text-ink-3" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-line-2/80 bg-card/40 px-4 py-2.5 text-[11px] text-ink-3">
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1"><span className="kbd">↑</span><span className="kbd">↓</span>选择</span>
                <span className="flex items-center gap-1"><span className="kbd">↵</span>打开</span>
              </span>
              <span className="flex items-center gap-1.5 text-ink-4"><LibraryBig size={12} />{assets.length} 个资产 <ArrowRight size={12} /></span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

