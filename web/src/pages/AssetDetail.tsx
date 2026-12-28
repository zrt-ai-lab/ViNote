import clsx from 'clsx';
import {
  ArrowLeft, ArrowUpRight, BookmarkPlus, CircleAlert, History, Layers3, Loader2,
  Network, Play, RefreshCw, ScrollText, Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { cancelJob, createHighlight, createTranscriptionJob, getAsset, type AssetDetail as AssetDetailData, type Flashcard, type Job, type Segment } from '../api/v2';
import AssetPlayer from '../components/AssetPlayer';
import { canSeekAsset, seekTo } from '../components/AssetPlayer.model';
import AssetQuestionPanel from '../components/AssetQuestionPanel';
import ChapterOutline from '../components/ChapterOutline';
import LiveSummary from '../components/LiveSummary';
import FloatingPlayer from '../components/FloatingPlayer';
import TranscriptionProgress from '../components/TranscriptionProgress';
import TranscriptTimeline from '../components/TranscriptTimeline';
import FlashcardDeck from '../components/FlashcardDeck';
import { AssetExport, AssetMap } from '../components/AssetOutputs';
import { connectionErrorText, isTerminalJobStatus, statusLabel } from '../components/TranscriptionProgress.model';
import { toast } from '../components/toastStore';
import { Button } from '../ui/Button';
import { AssetCover, PlatformBadge } from '../ui/Cover';
import { PLATFORM, platformOfAsset } from '../ui/platform';
import { SegmentedTabs } from '../ui/SegmentedTabs';
import { ASSET_FEATURES, type AssetView, type HueClass } from '../ui/spectrum';
import { formatClock, formatDay, formatDuration } from '../ui/time';
import { splitTitle } from '../ui/title';

const TRANSCRIPTION_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv']);
const VIEW_TABS = new Set<AssetView>(['chat', 'cards', 'mindmap', 'export']);

function safeExternalUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return null;
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function latestJob(jobs: Job[]): Job | null {
  const transcriptions = jobs.filter((job) => job.kind === 'transcribe').reverse();
  return transcriptions.find((job) => !isTerminalJobStatus(job.status)) ?? transcriptions[0] ?? null;
}

function totalDuration(asset: AssetDetailData): number {
  if (asset.duration_ms) return asset.duration_ms;
  return asset.segments.reduce((max, segment) => Math.max(max, segment.end_ms), 0);
}

function Chip({ icon: Icon, label, value, hue }: { icon: typeof Play; label: string; value: string; hue: HueClass }) {
  return (
    <div className={clsx('flex items-center gap-2.5 rounded-[13px] bg-card/80 px-3 py-2 ring-1 ring-white/50 backdrop-blur-md', hue)}>
      <span className="flex h-7 w-7 items-center justify-center rounded-[9px] hue-soft"><Icon size={14} strokeWidth={2.2} className="hue-text" /></span>
      <span className="min-w-0">
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-ink-3">{label}</span>
        <span className="num block truncate text-[13.5px] font-semibold text-ink">{value}</span>
      </span>
    </div>
  );
}

export default function AssetDetail() {
  const { assetId } = useParams();
  return assetId ? <AssetWorkspace key={assetId} assetId={assetId} /> : null;
}

function AssetWorkspace({ assetId }: { assetId: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [asset, setAsset] = useState<AssetDetailData | null>(null);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [jobError, setJobError] = useState('');
  const readVersion = useRef(0);
  const queryTab = new URLSearchParams(location.search).get('view') as AssetView | null;
  const view: AssetView = queryTab && VIEW_TABS.has(queryTab) ? queryTab : 'overview';

  const refresh = useCallback(async () => {
    const version = ++readVersion.current;
    try {
      const current = await getAsset(assetId);
      if (version === readVersion.current) { setAsset(current); setError(''); }
    } catch (err) {
      if (version === readVersion.current) setError(connectionErrorText(err, '加载失败'));
    }
  }, [assetId]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Knowledge answers link here with ?t=<ms>: start playback at that moment once the player exists.
  const deepLink = useRef<string | null>(null);
  const startAt = new URLSearchParams(location.search).get('t');
  useEffect(() => {
    if (!asset || startAt == null || deepLink.current === startAt) return;
    const ms = Number(startAt);
    if (!Number.isFinite(ms) || ms < 0) return;
    deepLink.current = startAt;
    const timer = window.setTimeout(() => {
      seekTo(ms);
      window.dispatchEvent(new CustomEvent('vinote:time', { detail: ms }));
    }, 450);
    return () => window.clearTimeout(timer);
  }, [asset, startAt]);

  const currentJob = useMemo(() => latestJob(asset?.jobs || []), [asset?.jobs]);
  const history = useMemo(() => asset?.jobs.filter((job) => job.kind === 'transcribe' && job.id !== currentJob?.id) ?? [], [asset?.jobs, currentJob?.id]);
  const sourceUrl = asset?.source_type === 'url' ? safeExternalUrl(asset.source_uri) : null;
  const sources = useMemo(() => new Map((asset?.segments ?? []).map((segment) => [segment.id, segment])), [asset?.segments]);

  const setTab = (next: AssetView) => {
    navigate(next === 'overview' ? location.pathname : location.pathname + '?view=' + next, { replace: true });
  };

  const retryJob = async () => {
    if (!asset || retrying) return;
    setRetrying(true); setJobError('');
    try {
      const job = await createTranscriptionJob(asset.id);
      ++readVersion.current;
      setAsset((previous) => previous ? { ...previous, jobs: [...previous.jobs.filter((item) => item.id !== job.id), job] } : previous);
      toast('已重新加入转录队列', 'success');
    } catch (err) {
      setJobError(err instanceof Error ? err.message : '创建转录任务失败');
    } finally { setRetrying(false); }
  };

  const cancelCurrentJob = async () => {
    if (!currentJob || cancelling) return;
    setCancelling(true); setJobError('');
    try {
      const job = await cancelJob(currentJob.id);
      setAsset((previous) => previous ? { ...previous, jobs: previous.jobs.map((item) => item.id === job.id ? job : item) } : previous);
      toast('正在取消转录', 'info');
    } catch (err) {
      setJobError(err instanceof Error ? err.message : '取消转录失败');
    } finally { setCancelling(false); }
  };

  const mergeCards = useCallback((cards: Flashcard[]) => {
    setAsset((current) => {
      if (!current) return current;
      const map = new Map(current.flashcards.map((card) => [card.id, card]));
      cards.forEach((card) => map.set(card.id, card));
      return { ...current, flashcards: [...map.values()] };
    });
  }, []);

  if (!asset && !error) {
    return (
      <div className="mx-auto w-full max-w-[1600px] px-5 py-10">
        <div className="skeleton h-40 rounded-[24px]" />
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
          <div className="skeleton h-[420px] rounded-[22px]" /><div className="skeleton h-[420px] rounded-[22px]" />
        </div>
      </div>
    );
  }
  if (!asset) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-3 px-5 py-24 text-center">
        <CircleAlert size={28} className="text-danger" />
        <p role="alert" className="text-[14px] text-ink-2">{error}</p>
        <Button variant="secondary" icon={RefreshCw} onClick={() => void refresh()}>重新加载</Button>
        <Link to="/library" className="text-[12.5px] font-semibold text-brand">返回视频知识库</Link>
      </div>
    );
  }

  const platform = platformOfAsset(asset);
  const running = Boolean(currentJob && !isTerminalJobStatus(currentJob.status));
  const remote = sourceUrl ? new URL(sourceUrl) : null;
  const canStart = !running && !asset.segments.length && Boolean(asset.source_uri)
    && (asset.source_type === 'upload' || (remote && TRANSCRIPTION_HOSTS.has(remote.hostname) && ['', '80', '443'].includes(remote.port)));
  const duration = totalDuration(asset);
  const seekable = canSeekAsset(asset);
  const transcriptHint = running ? '正在转录，完成后原文、卡片和导图会自动出现。'
    : currentJob && ['failed', 'cancelled', 'error'].includes(currentJob.status) ? '转录没有完成，可以重试，或重新导入来源。'
      : canStart ? '还没有转录原文，先启动转录。' : '这个来源暂时没有可用的转录原文。';
  const counts = {
    overview: asset.segments.length,
    chat: 0,
    cards: asset.flashcards.length,
    mindmap: asset.mindmap?.root.children.length ?? 0,
    export: asset.segments.length,
  };
  const highlight = async (segment: Segment) => {
    try {
      await createHighlight(asset.id, { start_ms: segment.start_ms, end_ms: segment.end_ms, text_snapshot: segment.edited_text || segment.text, segment_id: segment.id });
      toast('已摘录这句原文', 'success');
      void refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : '摘录失败', 'error');
    }
  };
  const highlighted = new Set(asset.highlights.flatMap((item) => (typeof item.segment_id === 'string' ? [item.segment_id] : [])));
  const feature = ASSET_FEATURES.find((item) => item.key === view) ?? ASSET_FEATURES[0];

  return (
    <div className="pb-28">
      <header className="relative isolate overflow-hidden">
        <div className="absolute inset-0 -z-10">
          <AssetCover asset={asset} className="h-full w-full scale-125 opacity-55 blur-[60px] saturate-150" />
          <div className="absolute inset-0 bg-gradient-to-b from-paper/40 via-paper/80 to-paper" />
        </div>
        <div className="mx-auto w-full max-w-[1600px] px-5 pb-5 pt-5 sm:px-8 lg:px-12 lg:pt-7">
          <div className="flex items-center justify-between gap-3">
            <Link to="/library" className="inline-flex items-center gap-1.5 rounded-full bg-card/70 px-3 py-1.5 text-[12px] font-semibold text-ink-2 ring-1 ring-line-2 backdrop-blur-md transition hover:text-ink">
              <ArrowLeft size={13} />视频知识库
            </Link>
            <div className="flex items-center gap-2">
              {sourceUrl && (
                <a href={sourceUrl} target="_blank" rel="noreferrer" className={clsx('btn btn-secondary btn-sm')}>
                  <ArrowUpRight size={13} />打开来源
                </a>
              )}
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-end justify-between gap-5">
            <div className="min-w-0 max-w-4xl">
              <div className="flex flex-wrap items-center gap-2">
                <PlatformBadge platform={platform} />
                {asset.source_type === 'upload' && <span className="hue-chip hue-ink">本地文件</span>}
                {running && <span className="hue-chip hue-live"><span className="hue-dot hue-live" />处理中</span>}
                <span className="text-[11.5px] text-ink-3">{formatDay(asset.created_at)} 导入</span>
              </div>
              <h1 title={asset.title} className="title-font mt-3 line-clamp-2 text-[22px] font-semibold leading-[1.3] text-ink sm:text-[27px] lg:text-[30px]">{splitTitle(asset.title).main}</h1>
              {splitTitle(asset.title).course && <p className="mt-1.5 line-clamp-1 text-[13px] text-ink-3" title={splitTitle(asset.title).course ?? undefined}>来自课程：{splitTitle(asset.title).course}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Chip icon={ScrollText} label="原文" value={asset.segments.length ? asset.segments.length + ' 句' : '待转录'} hue="hue-transcript" />
              <Chip icon={Play} label="时长" value={duration ? formatDuration(duration) : '—'} hue="hue-brand" />
              <Chip icon={Layers3} label="卡片" value={asset.flashcards.length + ' 张'} hue="hue-cards" />
              <Chip icon={Network} label="导图" value={asset.mindmap ? (asset.mindmap.root.children.length + ' 支') : '未生成'} hue="hue-map" />
            </div>
          </div>
        </div>
      </header>

      <div className="sticky top-0 z-20 -mt-1 border-b border-line/70 bg-paper/80 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-3 overflow-x-auto px-5 py-2.5 no-scrollbar sm:px-8 lg:px-12">
          <SegmentedTabs<AssetView>
            layoutId="asset-view" value={view} onChange={setTab} size="lg" ariaLabel="资产工作区视图"
            items={ASSET_FEATURES.map((item) => ({ key: item.key, label: item.label, icon: item.icon, hue: item.hue, count: item.key === 'cards' ? asset.flashcards.length : item.key === 'chat' ? undefined : counts[item.key] || undefined }))}
          />
          <div className="hidden shrink-0 items-center gap-2 lg:flex">
            {history.length > 0 && (
              <details className="group relative">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-3 transition hover:bg-ink/[0.05] hover:text-ink">
                  <History size={12} />转录历史 {history.length}
                </summary>
                <div className="absolute right-0 top-full z-30 mt-2 w-64 rounded-[14px] bg-card p-2 shadow-float ring-1 ring-line">
                  {history.map((job) => (
                    <div key={job.id} className="flex items-center justify-between gap-2 rounded-[9px] px-2 py-1.5 text-[11.5px] text-ink-2">
                      <span>{statusLabel(job.status)}</span>
                      <span className="text-ink-4">{job.attempt > 1 ? '第 ' + job.attempt + ' 次 · ' : ''}{formatDay(job.updated_at || job.created_at)}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
            {currentJob && <span className={clsx('hue-chip', running ? 'hue-live' : 'hue-ink')}>{running && <Loader2 size={11} className="animate-spin" />}{statusLabel(currentJob.status)}</span>}
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-[1600px] px-5 pt-5 sm:px-8 lg:px-12">
        {error && <p role="alert" className="mb-4 flex items-center gap-2 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger"><CircleAlert size={14} />刷新资产失败：{error}</p>}

        {currentJob && (running || !asset.segments.length) && (
          <div className={clsx('mb-5 overflow-hidden rounded-[18px] bg-card ring-1 ring-line', running ? 'shadow-card' : '')}>
            <TranscriptionProgress key={currentJob.id} jobId={currentJob.id} compact cancelling={cancelling} onCancel={() => void cancelCurrentJob()} onTerminal={refresh} />
          </div>
        )}

        {!asset.segments.length && !running && (
          <div className="mb-5 flex flex-wrap items-center gap-3 rounded-[16px] bg-card px-4 py-3.5 text-[13px] text-ink-2 ring-1 ring-line">
            <CircleAlert size={15} className="shrink-0 text-warning" />
            <span className="min-w-0 flex-1">{transcriptHint}</span>
            {canStart
              ? <Button variant="primary" size="sm" icon={Sparkles} loading={retrying} onClick={() => void retryJob()}>{currentJob ? '重试转录' : '启动转录'}</Button>
              : <Link to="/#import" className={clsx('btn btn-secondary btn-sm')}>重新导入</Link>}
            {jobError && <span role="alert" className="text-[12px] text-danger">{jobError}</span>}
          </div>
        )}

        <AnimatePresence mode="wait">
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
          >
            {view === 'overview' && (
              <>
              <LiveSummary assetId={asset.id} transcribing={running} transcriptSize={asset.segments.length} canSeek={seekable} source={asset.source_type === 'url' ? asset.source_uri : null} />
              <ChapterOutline chapters={asset.chapters ?? []} duration={duration} canSeek={seekable} fromMindmap={Boolean(asset.mindmap)} />
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(380px,0.85fr)] xl:grid-cols-[minmax(0,1.25fr)_minmax(420px,0.75fr)]">
                <section className={clsx('overflow-hidden rounded-[22px] bg-card shadow-card ring-1 ring-line hue-transcript')}>
                  <div className="relative bg-[#111318]">
                    <div className="[&_iframe]:aspect-video [&_video]:aspect-video [&_video]:w-full [&_audio]:w-full [&_audio]:p-6 [&_a]:m-6 [&_a]:inline-block [&_a]:text-[13px] [&_a]:font-semibold [&_a]:text-white [&_p]:p-10 [&_p]:text-white/70">
                      <AssetPlayer asset={asset} className="block w-full" linkClassName="inline-block rounded-lg bg-white/10 px-4 py-2 text-[13px] font-semibold text-white" fallback="这个来源没有可播放的媒体，右侧可以直接阅读原文。" />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <p className="text-[12px] text-ink-3">播放器与句子联动{seekable ? '：点击右侧任意一句跳到对应画面' : '：当前来源不支持站内跳转'}</p>
                    <span className="text-[11px] text-ink-4">{PLATFORM[platform].label}</span>
                  </div>
                  <div className="grid gap-2 border-t border-line-2 p-3 sm:grid-cols-2">
                    {ASSET_FEATURES.filter((item) => item.key !== 'overview').map((item) => {
                      const Icon = item.icon;
                      const failures = asset.pipeline_failures ?? {};
                      const meta = item.key === 'chat' ? '基于原文问答'
                        : item.key === 'cards' ? (failures.cards ? '自动提炼失败，点击重试' : asset.flashcards.length ? asset.flashcards.length + ' 张待复习' : '转录后自动生成')
                        : item.key === 'mindmap' ? (failures.mindmap ? '自动生成失败，点击重试' : asset.mindmap ? asset.mindmap.root.children.length + ' 个分支' : '一键生成')
                        : '7 种格式';
                      return (
                        <button key={item.key} type="button" onClick={() => setTab(item.key)} className={clsx('group flex items-center gap-2.5 rounded-[14px] bg-paper/60 px-3 py-2.5 text-left ring-1 ring-line-2 transition hover:bg-card hover:shadow-card', item.hue)}>
                          <span className="hue-tile h-8 w-8 rounded-[10px] transition-transform duration-500 [transition-timing-function:var(--ease-bounce)] group-hover:-rotate-6 group-hover:scale-110"><Icon size={15} strokeWidth={2.2} /></span>
                          <span className="min-w-0">
                            <span className="block text-[12.5px] font-semibold text-ink">{item.label}</span>
                            <span className="block truncate text-[11px] text-ink-3">{meta}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
                <section className={clsx('flex max-h-[min(76vh,760px)] min-h-[420px] flex-col rounded-[22px] bg-card p-4 shadow-card ring-1 ring-line')} aria-labelledby="transcript-heading">
                  <div className="flex items-center justify-between gap-2 px-1 pb-2">
                    <h2 id="transcript-heading" className="title-font flex items-center gap-2 text-[16px] font-semibold text-ink"><ScrollText size={16} className="text-transcript" />时间轴原文</h2>
                    {duration > 0 && <span className="timecode text-[11px] text-ink-4">{formatClock(duration)}</span>}
                  </div>
                  <TranscriptTimeline
                    segments={asset.segments} emptyMessage={transcriptHint} canSeek={seekable}
                    highlighted={highlighted} onHighlight={(segment) => void highlight(segment)} className="min-h-0 flex-1"
                  />
                </section>
              </div>
              </>
            )}

            {view === 'chat' && (
              <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
                <div className="min-h-[min(76vh,720px)]">
                  <AssetQuestionPanel
                    key={asset.id} assetId={asset.id}
                    disabled={running || !asset.segments.length}
                    disabledReason={running ? '转录完成后就能对话了。' : !asset.segments.length ? '这个资产还没有转录原文。' : undefined}
                  />
                </div>
                <aside className="space-y-4">
                  <section className="rounded-[20px] bg-card p-4 shadow-card ring-1 ring-line">
                    <h3 className="title-font text-[14.5px] font-semibold text-ink">问答怎么工作</h3>
                    <ol className="mt-3 space-y-2.5 text-[12.5px] leading-6 text-ink-3">
                      {['只在当前资产的转录原文里检索', '回答给出可点回播放的时间点引用', '对话记录保存在这个资产下'].map((item, index) => (
                        <li key={item} className="flex gap-2.5"><span className="num mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--color-chat)_12%,var(--color-card))] text-[11px] font-semibold text-chat">{index + 1}</span>{item}</li>
                      ))}
                    </ol>
                  </section>
                  <section className="rounded-[20px] bg-card p-4 shadow-card ring-1 ring-line">
                    <h3 className="title-font text-[14.5px] font-semibold text-ink">继续沉淀</h3>
                    <div className="mt-3 space-y-1.5">
                      <button type="button" onClick={() => setTab('cards')} className="flex w-full items-center gap-2 rounded-[11px] px-2.5 py-2 text-left text-[12.5px] text-ink-2 transition hover:bg-paper-2"><Layers3 size={14} className="text-cards" />查看知识卡片</button>
                      <button type="button" onClick={() => setTab('mindmap')} className="flex w-full items-center gap-2 rounded-[11px] px-2.5 py-2 text-left text-[12.5px] text-ink-2 transition hover:bg-paper-2"><Network size={14} className="text-map" />展开思维导图</button>
                      {asset.segments[0] && (
                        <button type="button" onClick={() => void highlight(asset.segments[0])} className="flex w-full items-center gap-2 rounded-[11px] px-2.5 py-2 text-left text-[12.5px] text-ink-2 transition hover:bg-paper-2"><BookmarkPlus size={14} className="text-export" />摘录第一句</button>
                      )}
                    </div>
                  </section>
                  <section className={clsx('rounded-[20px] px-4 py-3.5 ring-1 ring-line', feature.hue)}>
                    <p className="eyebrow">{feature.label}</p>
                    <p className="mt-1.5 text-[12px] leading-6 text-ink-3">{feature.description}</p>
                  </section>
                </aside>
              </div>
            )}

            {view === 'cards' && (
              <FlashcardDeck
                asset={asset} sources={sources} canSeek={seekable || Boolean(sourceUrl)}
                disabled={running || !asset.segments.length} disabledReason={transcriptHint}
                onCards={mergeCards} onRefresh={refresh}
              />
            )}

            {view === 'mindmap' && <AssetMap asset={asset} onGenerated={() => void refresh()} />}
            {view === 'export' && <AssetExport asset={asset} />}
          </motion.div>
        </AnimatePresence>
      </div>
      <FloatingPlayer key={view} asset={asset} enabled={view !== 'overview'} />
    </div>
  );
}
