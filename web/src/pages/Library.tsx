import clsx from 'clsx';
import {
  ArrowUpRight, Highlighter, LayoutGrid, LibraryBig, List, MessageCircle, Plus, Search, SlidersHorizontal, Trash2, X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { deleteAsset, listTrash, restoreAsset, type Asset } from '../api/v2';
import TrashDrawer from '../components/TrashDrawer';
import HighlightsBoard from '../components/HighlightsBoard';
import { toast } from '../components/toastStore';
import { AssetCover, PlatformBadge } from '../ui/Cover';
import { platformOfAsset } from '../ui/platform';
import { EmptyState } from '../ui/EmptyState';
import { notifyAssetsChanged } from '../ui/events';
import { useAssets } from '../ui/useAssets';
import { SegmentedTabs } from '../ui/SegmentedTabs';
import { ASSET_FEATURES, type AssetView } from '../ui/spectrum';
import { formatDay } from '../ui/time';
import { splitTitle } from '../ui/title';

type FilterKey = 'all' | AssetView | 'highlights';
type SortKey = 'recent' | 'title' | 'oldest';

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'recent', label: '最新导入' },
  { key: 'oldest', label: '最早导入' },
  { key: 'title', label: '标题 A→Z' },
];

function hrefFor(asset: Asset, view: FilterKey): string {
  const base = '/assets/' + encodeURIComponent(asset.id);
  return view === 'all' || view === 'overview' ? base : base + '?view=' + view;
}

function actionsFor(view: FilterKey) {
  return view === 'all' || view === 'overview'
    ? ASSET_FEATURES.filter((item) => item.key !== 'overview')
    : ASSET_FEATURES.filter((item) => item.key === view);
}

function Card({ asset, view, layout }: { asset: Asset; view: FilterKey; layout: 'grid' | 'list' }) {
  const platform = platformOfAsset(asset);
  const actions = actionsFor(view);
  if (layout === 'list') {
    return (
      <motion.div layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        <div className="group flex items-center gap-4 rounded-[16px] bg-card p-2.5 ring-1 ring-line transition-shadow hover:shadow-card">
          <Link to={hrefFor(asset, view)} className="relative h-14 w-24 shrink-0 overflow-hidden rounded-[10px] ring-1 ring-black/5">
            <AssetCover asset={asset} compact className="h-full w-full" />
          </Link>
          <Link to={hrefFor(asset, view)} className="min-w-0 flex-1">
            <p className="truncate text-[13.5px] font-semibold text-ink">{splitTitle(asset.title).main}</p>
            {splitTitle(asset.title).course && <p className="truncate text-[11.5px] text-ink-4">{splitTitle(asset.title).course}</p>}
            <p className="mt-1 flex items-center gap-2 text-[11.5px] text-ink-3"><PlatformBadge platform={platform} /><span>{formatDay(asset.created_at)}</span></p>
          </Link>
          <div className="hidden shrink-0 items-center gap-1 sm:flex">
            {actions.map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.key} to={'/assets/' + encodeURIComponent(asset.id) + '?view=' + item.key} title={item.label} aria-label={item.label} className={clsx('flex h-8 w-8 items-center justify-center rounded-[9px] text-ink-3 transition hover:bg-paper-2', item.hue)}>
                  <Icon size={14} strokeWidth={2.1} className="transition group-hover:hue-text" />
                </Link>
              );
            })}
          </div>
        </div>
      </motion.div>
    );
  }
  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
      <article className="group relative flex h-full flex-col overflow-hidden rounded-[20px] bg-card shadow-card ring-1 ring-line transition-all duration-500 [transition-timing-function:var(--ease-spring)] hover:-translate-y-1 hover:shadow-lift">
        <Link to={hrefFor(asset, view)} className="relative block aspect-[16/9] overflow-hidden">
          <AssetCover asset={asset} className="h-full w-full" />
          <span className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
          <span className="absolute left-2.5 top-2.5"><PlatformBadge platform={platform} onDark /></span>
          <span className="absolute bottom-2 left-2.5 font-mono text-[10px] text-white/75">{formatDay(asset.created_at)}</span>
        </Link>
        <div className="flex min-w-0 flex-1 flex-col p-3.5">
          <Link to={hrefFor(asset, view)} title={asset.title} className="line-clamp-2 text-[13.5px] font-semibold leading-5 text-ink transition-colors hover:text-brand">{splitTitle(asset.title).main}</Link>
          {splitTitle(asset.title).course && <p className="mt-0.5 truncate text-[11.5px] text-ink-4">{splitTitle(asset.title).course}</p>}
          <div className="mt-3 flex min-w-0 items-center gap-1">
            {actions.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.key} to={'/assets/' + encodeURIComponent(asset.id) + '?view=' + item.key}
                  title={item.label} aria-label={item.label}
                  className={clsx('flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[8px] bg-paper-2/70 px-1.5 text-[11px] font-semibold text-ink-3 transition hover:bg-paper-3 hover:text-ink', item.hue)}
                >
                  <Icon size={12} strokeWidth={2.2} />{item.short}
                </Link>
              );
            })}
            <Link to={hrefFor(asset, view)} className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-ink-4 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-paper-2 hover:text-brand" aria-label="打开资产">
              <ArrowUpRight size={13} />
            </Link>
          </div>
        </div>
      </article>
    </motion.div>
  );
}

export default function Library() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('view') as FilterKey | null;
  const view: FilterKey = requested && (requested === 'all' || requested === 'highlights' || ASSET_FEATURES.some((item) => item.key === requested)) ? requested : 'all';
  const { assets, loading, error, refresh } = useAssets();
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<SortKey>('recent');
  const [removed, setRemoved] = useState<Asset | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashCount, setTrashCount] = useState(0);
  const refreshTrash = useCallback(() => { void listTrash().then((result) => setTrashCount(result.items.length)).catch(() => undefined); }, []);
  useEffect(() => { refreshTrash(); }, [refreshTrash]);

  useEffect(() => { void refresh().catch(() => undefined); }, [refresh]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const list = normalized
      ? assets.filter((asset) => (asset.title + ' ' + (asset.source_uri || '')).toLocaleLowerCase().includes(normalized))
      : [...assets];
    if (sort === 'title') return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    if (sort === 'oldest') return list.reverse();
    return list;
  }, [assets, query, sort]);

  const setView = (next: FilterKey) => {
    const params2 = new URLSearchParams(params);
    if (next === 'all') params2.delete('view'); else params2.set('view', next);
    setParams(params2, { replace: true });
  };

  const setFilterQuery = (value: string) => {
    setQuery(value);
    const next = new URLSearchParams(params);
    if (value.trim()) next.set('q', value); else next.delete('q');
    setParams(next, { replace: true });
  };

  const remove = useCallback(async (asset: Asset) => {
    setRemoved(asset);
    try {
      await deleteAsset(asset.id);
      notifyAssetsChanged();
      setTrashCount((count) => count + 1);
      toast('已把「' + asset.title.slice(0, 24) + '」移到回收站', 'success', {
        action: {
          label: '撤销',
          onClick: () => {
            void restoreAsset(asset.id).then(() => { notifyAssetsChanged(); refreshTrash(); toast('已恢复', 'success'); }).catch((err: unknown) => toast(err instanceof Error ? err.message : '恢复失败', 'error'));
          },
        },
        duration: 8000,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
    } finally {
      window.setTimeout(() => setRemoved(null), 400);
    }
  }, [refreshTrash]);

  const counts = useMemo(() => {
    const value: Record<string, number> = { all: assets.length };
    ASSET_FEATURES.forEach((item) => { value[item.key] = 0; });
    return value;
  }, [assets]);

  const active = ASSET_FEATURES.find((item) => item.key === view);
  const title = view === 'all' ? '视频知识库' : view === 'highlights' ? '我的摘录' : active?.label ?? '视频知识库';
  const description = view === 'all' ? '所有导入的视频与文件都在这里。打开任意一项，继续转录、对话、复习或导出。' : view === 'highlights' ? '从所有视频里收下的关键句，按视频归组，随时回到原片。' : active?.description ?? '';

  return (
    <div className="mx-auto w-full max-w-[1760px] px-5 pb-28 pt-8 sm:px-8 lg:px-12 lg:pt-10 xl:px-14">
      <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[12px] font-semibold text-ink-3"><span className="hue-dot hue-transcript" />LIBRARY</p>
          <h1 className="title-font mt-2.5 text-[30px] font-semibold leading-tight text-ink sm:text-[36px]">{title}</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] leading-6 text-ink-2">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {view !== 'highlights' && (
            <>
          <label className="relative min-w-[210px] flex-1 lg:w-[280px] lg:flex-none">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-4" aria-hidden="true" />
            <input
              id="library-search" value={query} onChange={(event) => setFilterQuery(event.target.value)}
              placeholder="搜索标题或来源…" aria-label="搜索资产"
              className="field hue-transcript h-10 pl-9 pr-8 text-[13px]"
            />
            {query && <button type="button" onClick={() => setFilterQuery('')} aria-label="清空搜索" className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-paper-2 text-ink-3"><X size={11} /></button>}
          </label>
          <div className="flex h-10 items-center gap-1 rounded-[12px] bg-card px-1 ring-1 ring-line">
            <SlidersHorizontal size={13} className="ml-1.5 text-ink-4" />
            <select aria-label="排序方式" value={sort} onChange={(event) => setSort(event.target.value as SortKey)} className="h-8 cursor-pointer bg-transparent pl-1 pr-1 text-[12.5px] font-semibold text-ink-2 outline-none">
              {SORTS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </div>
          <div className="flex h-10 items-center gap-0.5 rounded-[12px] bg-card p-1 ring-1 ring-line">
            <button type="button" onClick={() => setLayout('grid')} aria-label="网格视图" aria-pressed={layout === 'grid'} className={clsx('flex h-8 w-8 items-center justify-center rounded-[9px] transition', layout === 'grid' ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink')}><LayoutGrid size={14} /></button>
            <button type="button" onClick={() => setLayout('list')} aria-label="列表视图" aria-pressed={layout === 'list'} className={clsx('flex h-8 w-8 items-center justify-center rounded-[9px] transition', layout === 'list' ? 'bg-ink text-paper' : 'text-ink-3 hover:text-ink')}><List size={14} /></button>
          </div>
            </>
          )}
          <button type="button" onClick={() => setTrashOpen(true)} className="relative flex h-10 items-center gap-1.5 rounded-[12px] bg-card px-3 text-[12.5px] font-semibold text-ink-2 ring-1 ring-line transition hover:text-ink" aria-label={'回收站' + (trashCount ? '，' + trashCount + ' 项' : '')}>
            <Trash2 size={14} />回收站
            {trashCount > 0 && <span className="num ml-0.5 rounded-full bg-ink/[0.07] px-1.5 text-[11px] text-ink-3">{trashCount}</span>}
          </button>
          <Link to="/#import" className={clsx('btn btn-primary btn-md')}><Plus size={15} strokeWidth={2.4} />导入</Link>
        </div>
      </header>
      <TrashDrawer open={trashOpen} onClose={() => setTrashOpen(false)} onChange={setTrashCount} />

      <div className="mt-7 flex items-center justify-between gap-3 overflow-x-auto no-scrollbar">
        <SegmentedTabs<FilterKey>
          layoutId="library-view" value={view} onChange={setView} size="lg" ariaLabel="按知识形态筛选"
          items={[{ key: 'all', label: '全部资产', count: counts.all }, ...ASSET_FEATURES.map((item) => ({ key: item.key as FilterKey, label: item.label, icon: item.icon, hue: item.hue })), { key: 'highlights', label: '我的摘录', icon: Highlighter, hue: 'hue-transcript' }]}
        />
      </div>

      {error && <p role="alert" className="mt-6 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">{error}</p>}

      {view === 'highlights' ? <HighlightsBoard /> : loading ? (
        <div className={clsx('mt-6 grid gap-4', layout === 'grid' ? 'sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4' : 'grid-cols-1')}>
          {[0, 1, 2, 3, 4, 5].map((index) => <div key={index} className={clsx('skeleton', layout === 'grid' ? 'h-[230px] rounded-[20px]' : 'h-[76px] rounded-[16px]')} />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-6 rounded-[22px] border border-dashed border-line bg-card/40">
          <EmptyState
            icon={LibraryBig} hue="hue-transcript"
            title={assets.length === 0 ? '还没有资产' : '没有匹配的资产'}
            description={assets.length === 0 ? '从工作台粘贴链接或上传文件，第一项资产就会出现在这里。' : '换一个关键词，或切换到「全部资产」看看。'}
            action={<Link to="/#import" className={clsx('btn btn-primary btn-md')}><Plus size={15} />导入第一个资产</Link>}
          />
        </div>
      ) : (
        <>
          <p className="mt-5 text-[11.5px] text-ink-3">{filtered.length} 项{query ? '匹配「' + query + '」' : ''}</p>
          <motion.div layout className={clsx('mt-3 grid gap-4', layout === 'grid' ? 'sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4' : 'grid-cols-1 gap-2')}>
            <AnimatePresence mode="popLayout">
              {filtered.filter((asset) => asset.id !== removed?.id).map((asset) => (
                <div key={asset.id} className="group/card relative">
                  <Card asset={asset} view={view} layout={layout} />
                  <button
                    type="button" onClick={() => void remove(asset)} aria-label={'删除 ' + asset.title} title="删除"
                    className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-[8px] bg-black/45 text-white/80 opacity-0 backdrop-blur-md transition hover:bg-danger hover:text-white focus:opacity-100 group-hover/card:opacity-100"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </AnimatePresence>
          </motion.div>
        </>
      )}

      <div className="mt-14 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {ASSET_FEATURES.map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.key} to={'/library?view=' + item.key} className={clsx('group flex items-start gap-3 rounded-[16px] bg-card/60 p-3.5 ring-1 ring-line-2 transition hover:bg-card hover:shadow-card', item.hue)}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] hue-tile"><Icon size={15} strokeWidth={2.2} /></span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-semibold text-ink">{item.label}</span>
                <span className="mt-0.5 block text-[11px] leading-5 text-ink-3">{item.description}</span>
              </span>
            </Link>
          );
        })}
      </div>
      <p className="mt-6 flex items-center gap-1.5 text-[11px] text-ink-4">
        <MessageCircle size={11} />想跨视频提问？去
        <Link to="/knowledge" className="font-semibold text-brand">知识问答</Link>
        ；想找新视频？用
        <Link to="/search" className="font-semibold text-brand">发现视频</Link>
        描述你想看的东西。
      </p>
    </div>
  );
}

