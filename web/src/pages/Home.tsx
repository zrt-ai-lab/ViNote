import clsx from 'clsx';
import {
  ArrowRight, ArrowUpRight, AudioLines, Captions, CircleAlert, Layers3, Link2, Loader2, MessageCircle,
  Network, ScrollText, Search, Sparkles, Upload, Video, Wand2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { createAsset, getDashboard, importSeries, previewLink, uploadAsset, type Asset, type LinkPreview } from '../api/v2';
import SeriesPicker from '../components/SeriesPicker';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { btn } from '../ui/btn';
import { AssetCover, PlatformBadge } from '../ui/Cover';
import { platformOfAsset } from '../ui/platform';
import { notifyAssetsChanged, openTray, refreshTray } from '../ui/events';
import { pop, rise, spring } from '../ui/motion';
import { ASSET_FEATURES } from '../ui/spectrum';
import { formatDuration, formatDay } from '../ui/time';
import { splitTitle } from '../ui/title';
import { useAssets } from '../ui/useAssets';
import { toast } from '../components/toastStore';
import { createSearchSessionId, getSearchSessionUrl } from './searchAgentSession';

const ACCEPT = 'video/*,audio/*,.srt,.vtt,.txt';
const URL_PATTERN = /^(https?:\/\/|\/\/)/i;

function looksLikeUrl(value: string): boolean {
  const text = value.trim();
  if (!text) return false;
  return URL_PATTERN.test(text) || /https?:\/\/[^\s]*douyin\.com/i.test(text);
}

const FLOW_Y = [42, 96, 150, 204, 258];
const FLOW_PREVIEW = [
  { lead: '0:34', text: '隔夜饭要先打散，粒粒分明' },
  { lead: '问', text: '锅气是怎么来的？', chip: '4:12' },
  { lead: 'Q', text: '为什么要大火快炒？' },
  { lead: '', text: '蛋炒饭 › 米饭 · 火候 · 调味' },
  { lead: '', text: 'Markdown · SRT · CSV · JSON' },
];
const FLOW_SUBTITLES = [
  ['0:34', '隔夜饭要先打散，炒出来粒粒分明'],
  ['4:12', '锅烧热再下油，大火快炒才有锅气'],
  ['5:55', '蛋液先下锅，再倒米饭裹匀'],
];
const FLOW_STEP_MS = 2200;

/** One video playing on the left; five real knowledge outputs light up on the right. */
function KnowledgeFlow() {
  const [tick, setTick] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (hover !== null) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), FLOW_STEP_MS);
    return () => window.clearInterval(timer);
  }, [hover]);
  const active = hover ?? tick % ASSET_FEATURES.length;
  const subtitle = FLOW_SUBTITLES[tick % FLOW_SUBTITLES.length];

  return (
    <div className="relative aspect-[440/300] w-full select-none" aria-hidden="true">
      <svg viewBox="0 0 440 300" className="absolute inset-0 h-full w-full overflow-visible">
        <defs>
          <filter id="flow-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3.2" />
          </filter>
          {ASSET_FEATURES.map((feature) => (
            <linearGradient key={feature.key} id={'flow-' + feature.key} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#171a21" stopOpacity="0.25" />
              <stop offset="100%" stopColor={feature.hex} />
            </linearGradient>
          ))}
        </defs>
        {ASSET_FEATURES.map((feature, index) => {
          const y = FLOW_Y[index];
          const d = 'M178 150 C 214 150, 222 ' + y + ', 258 ' + y;
          const on = index === active;
          return (
            <g key={feature.key}>
              {on && <path d={d} stroke={feature.hex} strokeWidth="7" fill="none" opacity="0.35" filter="url(#flow-glow)" />}
              <motion.path
                d={d} fill="none" strokeLinecap="round" stroke={'url(#flow-' + feature.key + ')'}
                initial={{ pathLength: 0 }} animate={{ pathLength: 1, strokeWidth: on ? 3 : 1.6, opacity: on ? 1 : 0.38 }}
                transition={{ pathLength: { duration: 0.9, delay: 0.35 + index * 0.08, ease: [0.16, 1, 0.3, 1] }, strokeWidth: spring.snappy, opacity: { duration: 0.3 } }}
              />
              <circle r={on ? 3.2 : 2} fill={feature.hex} opacity={on ? 1 : 0.45}>
                <animateMotion dur={on ? '1.1s' : '2.6s'} repeatCount="indefinite" begin={index * 0.3 + 's'} path={d} />
              </circle>
            </g>
          );
        })}
        <circle cx="178" cy="150" r="4" fill="#171a21" />
      </svg>

      <motion.div
        initial={{ opacity: 0, scale: 0.9, rotate: -3 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ ...spring.jelly, delay: 0.1 }}
        className="absolute left-0 top-1/2 w-[40%] -translate-y-1/2 rounded-[20px] bg-[#14171d] p-2 shadow-lift ring-1 ring-black/10"
      >
        <div className="relative aspect-video overflow-hidden rounded-[14px] bg-[linear-gradient(135deg,#343b4a,#12151b)]">
          <div className="absolute -left-6 -top-8 h-24 w-24 rounded-full bg-[#7467e6]/35 blur-2xl" />
          <div className="absolute -bottom-10 right-0 h-24 w-28 rounded-full bg-[#d8932a]/25 blur-2xl" />
          <span className="absolute left-2 top-2 rounded-[6px] bg-white/12 px-1.5 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-white/80 backdrop-blur">BILIBILI</span>
          <motion.span
            animate={{ scale: [1, 1.08, 1] }} transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 shadow-lg"
          >
            <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="#171a21"><path d="M7 4.8v14.4a1 1 0 0 0 1.5.86l11.4-7.2a1 1 0 0 0 0-1.72L8.5 3.94A1 1 0 0 0 7 4.8Z" /></svg>
          </motion.span>
          <div className="absolute inset-x-2 bottom-2 h-[3px] overflow-hidden rounded-full bg-white/20">
            <motion.div className="h-full rounded-full bg-[linear-gradient(90deg,#3c8dd8,#7467e6,#d4608c)]" animate={{ width: ['4%', '100%'] }} transition={{ duration: FLOW_STEP_MS * 3 / 1000, repeat: Infinity, ease: 'linear' }} />
          </div>
        </div>
        <div className="relative h-[40px] overflow-hidden px-1.5 pt-1.5">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={subtitle[0]} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="flex gap-1.5 text-[10.5px] leading-[15px] text-white/85"
            >
              <span className="shrink-0 font-mono text-[9.5px] text-white/45">{subtitle[0]}</span>
              <span className="line-clamp-2">{subtitle[1]}</span>
            </motion.p>
          </AnimatePresence>
        </div>
      </motion.div>

      {ASSET_FEATURES.map((feature, index) => {
        const Icon = feature.icon;
        const preview = FLOW_PREVIEW[index];
        const on = index === active;
        return (
          <motion.div
            key={feature.key}
            initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0, scale: on ? 1.04 : 1 }}
            transition={{ opacity: { delay: 0.55 + index * 0.07 }, x: { ...spring.bouncy, delay: 0.55 + index * 0.07 }, scale: spring.jelly }}
            onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}
            style={{ top: (FLOW_Y[index] / 300) * 100 + '%', left: (262 / 440) * 100 + '%', right: 0 }}
            className={clsx('absolute flex -translate-y-1/2 items-center gap-2 rounded-[13px] px-2 py-1.5 transition-[background-color,box-shadow] duration-300', feature.hue, on ? 'bg-card shadow-card ring-1 ring-line' : 'bg-card/40')}
          >
            <span className={clsx('flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] transition-colors duration-300', on ? 'hue-tile' : 'hue-soft hue-text')}><Icon size={14} strokeWidth={2.2} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11.5px] font-semibold leading-4 text-ink">{feature.label}</span>
              <span className="flex items-center gap-1 truncate text-[10.5px] leading-4 text-ink-3">
                {preview.lead && <span className="shrink-0 font-mono font-semibold hue-text">{preview.lead}</span>}
                <span className="truncate">{preview.text}</span>
                {preview.chip && <span className="shrink-0 rounded-full bg-ink px-1.5 font-mono text-[9px] font-semibold leading-[14px] text-paper">▶ {preview.chip}</span>}
              </span>
            </span>
          </motion.div>
        );
      })}
    </div>
  );
}


function Stat({ label, value, hue, hint, to }: { label: string; value: number; hue: string; hint: string; to?: string }) {
  const body = (
    <>
      <span className="absolute inset-x-0 top-0 h-[2px] hue-bg opacity-60" />
      <p className="flex items-center justify-between text-[11px] font-semibold text-ink-3">{label}{to && <ArrowUpRight size={12} className="opacity-0 transition-opacity group-hover:opacity-100" />}</p>
      <p className="num mt-0.5 text-[22px] font-semibold text-ink"><AnimatedNumber value={value} /></p>
      <p className="mt-0.5 text-[10.5px] text-ink-4">{hint}</p>
    </>
  );
  const className = clsx('group relative block overflow-hidden rounded-[16px] bg-card/70 px-4 py-3 ring-1 ring-line-2 transition-shadow hover:shadow-card', hue);
  return to ? <Link to={to} className={className}>{body}</Link> : <div className={className}>{body}</div>;
}

function RecentCard({ asset, index }: { asset: Asset; index: number }) {
  const platform = platformOfAsset(asset);
  return (
    <motion.div {...pop(0.04 * index)}>
      <Link
        to={'/assets/' + encodeURIComponent(asset.id)}
        className="group relative flex flex-col overflow-hidden rounded-[20px] border border-line bg-card shadow-card transition-all duration-500 [transition-timing-function:var(--ease-spring)] hover:-translate-y-1 hover:shadow-lift"
      >
        <div className="relative aspect-[16/9] overflow-hidden">
          <AssetCover asset={asset} className="h-full w-full" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/0 to-black/0 opacity-80" />
          <div className="absolute left-2.5 top-2.5"><PlatformBadge platform={platform} onDark /></div>
          {asset.duration_ms ? <span className="absolute bottom-2.5 right-2.5 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-white backdrop-blur-md">{formatDuration(asset.duration_ms)}</span> : null}
          <span className="absolute bottom-2.5 left-2.5 font-mono text-[10px] text-white/60">{formatDay(asset.created_at)}</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2 px-4 pb-3.5 pt-3">
          <h3 title={asset.title} className="line-clamp-2 text-[13.5px] font-semibold leading-5 text-ink">{splitTitle(asset.title).main}</h3>
          <div className="mt-auto flex items-center gap-1.5 text-[11px] font-semibold text-ink-3">
            {ASSET_FEATURES.slice(1, 5).map((feature) => {
              const Icon = feature.icon;
              return <span key={feature.key} className={clsx('flex h-6 w-6 items-center justify-center rounded-[7px] bg-paper-2/80', feature.hue)}><Icon size={12} strokeWidth={2.1} className="hue-text" /></span>;
            })}
            <span className="ml-auto inline-flex items-center gap-1 text-brand opacity-0 transition-opacity group-hover:opacity-100">打开 <ArrowUpRight size={12} /></span>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const { assets, loading } = useAssets();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'url' | 'file' | 'series' | null>(null);
  const [series, setSeries] = useState<LinkPreview | null>(null);
  const [dragging, setDragging] = useState(false);
  const [stats, setStats] = useState<{ failed_jobs: number; due_cards: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLInputElement>(null);

  const reloadStats = useCallback(() => {
    getDashboard().then((data) => setStats({ failed_jobs: data.failed_jobs, due_cards: data.due_cards })).catch(() => undefined);
  }, []);

  useEffect(() => { reloadStats(); }, [reloadStats]);

  useEffect(() => {
    if (location.hash !== '#import') return;
    window.requestAnimationFrame(() => {
      importRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      composer.current?.focus({ preventScroll: true });
    });
  }, [location.hash]);

  const isUrl = looksLikeUrl(draft);

  const submit = async () => {
    const value = draft.trim();
    if (!value || busy) return;
    if (!isUrl) { navigate(getSearchSessionUrl(createSearchSessionId(), value)); return; }
    setBusy('url');
    try {
      // A multi-part course opens a picker; a single video goes straight in.
      const preview = await previewLink(value).catch((error) => {
        // A Douyin share sentence must surface live-room and parse errors to the user;
        // silently falling back to createAsset would only create a doomed background job.
        if (/douyin\.com|iesdouyin\.com/i.test(value)) throw error;
        return null;
      });
      if (preview?.kind === 'series' && preview.items.length > 1) {
        setSeries(preview);
        return;
      }
      const asset = await createAsset({ title: preview?.title || value, source_type: 'url', source_uri: value });
      notifyAssetsChanged();
      setDraft('');
      toast(asset.duplicate ? '这条视频已经在知识库里了，直接打开' : '已开始处理这条视频', asset.duplicate ? 'info' : 'success');
      navigate('/assets/' + encodeURIComponent(asset.id));
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入失败', 'error');
    } finally { setBusy(null); }
  };

  const submitSeries = async (items: { url: string; title: string }[]) => {
    setBusy('series');
    try {
      const result = await importSeries(items);
      setSeries(null); setDraft('');
      notifyAssetsChanged(); refreshTray(); openTray('active');
      toast('已开始导入 ' + result.created + ' 集' + (result.skipped ? '，' + result.skipped + ' 集已在库里' : ''), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '导入失败', 'error');
    } finally { setBusy(null); }
  };

  const submitFile = async (file: File) => {
    if (busy) return;
    setBusy('file');
    try {
      const result = await uploadAsset(file);
      notifyAssetsChanged();
      reloadStats();
      toast('已上传 ' + file.name, 'success');
      navigate('/assets/' + encodeURIComponent(result.asset.id));
    } catch (err) {
      toast(err instanceof Error ? err.message : '上传失败', 'error');
    } finally { setBusy(null); }
  };

  const recent = useMemo(() => assets.slice(0, 8), [assets]);

  return (
    <div className="mx-auto w-full max-w-[1760px] px-5 pb-28 pt-8 sm:px-8 lg:px-12 lg:pt-14 xl:px-16">
      <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(340px,520px)] lg:gap-12">
        <div className="min-w-0">
          <motion.p {...rise(0)} className="flex items-center gap-2 text-[12px] font-semibold text-ink-3">
            <span className="hue-dot hue-brand" />ViNote 2.0 · 本地优先的视频知识工作台
          </motion.p>
          <motion.h1 {...rise(0.06)} className="display mt-4 text-[clamp(2.6rem,4.4vw,5.2rem)] text-ink">
            Video to <span className="text-spectrum">Everything</span>
          </motion.h1>
          <motion.p {...rise(0.1)} className="title-font mt-4 text-[clamp(1.15rem,1.8vw,1.6rem)] font-medium text-ink-2">
            让每一条视频，长成可阅读、可检索、可引用的知识。
          </motion.p>
          <motion.p {...rise(0.14)} className="mt-3 max-w-2xl text-[14px] leading-7 text-ink-3 sm:text-[15px]">
            粘一个链接或拖进一个文件。ViNote 会把它转录成可检索的时间轴原文，再长出对话、知识卡片、思维导图与可导出的笔记。
          </motion.p>
        </div>
        <motion.div {...rise(0.18)} className="relative hidden lg:block">
          <KnowledgeFlow />
        </motion.div>
      </div>

      <motion.div {...rise(0.2)} className="mt-10 lg:mt-12">
        <form
          onSubmit={(event) => { event.preventDefault(); void submit(); }}
          className="prism-ring group relative flex flex-col gap-2 rounded-[24px] bg-card p-2.5 shadow-card sm:flex-row sm:items-center"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3 px-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-paper-2 text-brand transition-transform duration-500 [transition-timing-function:var(--ease-bounce)] group-focus-within:scale-110">
              {isUrl ? <Link2 size={17} strokeWidth={2.2} /> : <Sparkles size={17} strokeWidth={2.2} />}
            </span>
            <label htmlFor="command" className="sr-only">粘贴视频链接，或用一句话描述想看的视频</label>
            <input
              id="command" ref={composer} value={draft} onChange={(event) => setDraft(event.target.value)}
              placeholder="粘贴视频链接或整段抖音分享文案，或直接说：找几个适合入门的 RAG 教程"
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent py-3 text-[14.5px] text-ink outline-none placeholder:text-ink-4"
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className={clsx('hidden rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors sm:block', isUrl ? 'bg-brand-soft text-brand' : 'bg-paper-2 text-ink-3')}>
              {isUrl ? '导入为资产' : draft.trim() ? '去发现视频' : '链接 / 描述'}
            </span>
            <button type="submit" disabled={!draft.trim() || Boolean(busy)} className={btn('primary', 'lg', 'min-w-[104px]')}>
              {busy === 'url' ? <Loader2 size={16} className="animate-spin" /> : isUrl ? <ArrowRight size={16} /> : <Search size={16} />}
              {isUrl ? '导入' : '发现'}
            </button>
          </div>
        </form>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {['找几个适合入门的 RAG 教程', '推荐讲解 Go 并发的实战视频', '摄影构图 中文'].map((item) => (
            <button key={item} type="button" onClick={() => { setDraft(item); composer.current?.focus(); }} className="rounded-full bg-card/70 px-3 py-1.5 text-[12px] font-medium text-ink-3 ring-1 ring-line-2 transition hover:text-ink hover:ring-ink-4">
              {item}
            </button>
          ))}
        </div>
      </motion.div>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <Stat label="知识资产" value={assets.length} hue="hue-transcript" hint="已沉淀的视频与文件" />
        <Stat label="今天待复习" value={stats?.due_cards ?? 0} hue="hue-cards" hint={stats?.due_cards ? '点这里开始复习' : '今天没有到期的卡片'} to="/review" />
        <Stat label="失败任务" value={stats?.failed_jobs ?? 0} hue="hue-danger" hint="可在后台任务里重试" />
      </div>

      <div ref={importRef} id="import" className="mt-10 scroll-mt-6 lg:mt-14">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="title-font text-[22px] font-semibold text-ink sm:text-[25px]">导入来源</h2>
            <p className="mt-1.5 text-[13px] text-ink-3">支持 B 站（含分 P 课程整套导入）、YouTube、抖音链接，以及本地视频、音频与字幕文件。同一条视频不会重复导入。</p>
          </div>
          <button type="button" onClick={() => fileInput.current?.click()} disabled={Boolean(busy)} className={btn('secondary', 'md')}>
            {busy === 'file' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
            选择文件
          </button>
        </div>
        <SeriesPicker key={series?.title ?? 'none'} preview={series} busy={busy === 'series'} onClose={() => setSeries(null)} onImport={(items) => void submitSeries(items)} />
        <input
          ref={fileInput} type="file" accept={ACCEPT} hidden
          onChange={(event) => { const file = event.target.files?.[0]; if (file) void submitFile(file); event.currentTarget.value = ''; }}
        />
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files?.[0]; if (file) void submitFile(file); }}
          className={clsx(
            'mt-4 rounded-[22px] border-2 border-dashed p-6 transition-colors duration-300 sm:p-8',
            dragging ? 'border-brand bg-brand-soft/60' : 'border-line bg-card/40 hover:border-ink-4',
          )}
        >
          <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left">
            <div className={clsx('relative flex h-16 w-16 shrink-0 items-center justify-center rounded-[18px] transition-transform duration-500 [transition-timing-function:var(--ease-bounce)]', dragging ? 'scale-110 bg-brand text-white' : 'bg-paper-2 text-brand')}>
              <Upload size={22} />
              {dragging && <motion.span layoutId="drop-pulse" className="absolute inset-0 rounded-[18px] ring-4 ring-brand/25" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-semibold text-ink">{dragging ? '松手开始导入' : '把视频、音频或字幕拖到这里'}</p>
              <p className="mt-1 text-[12.5px] leading-6 text-ink-3">MP4 / MOV / MKV / WEBM / MP3 / WAV / M4A / SRT / VTT / TXT · 上传后会立刻进入转录队列</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 sm:hidden">
              {[[Link2, '视频链接'], [Video, '本地视频'], [AudioLines, '音频'], [Captions, '字幕']].map(([Icon, label]) => {
                const Glyph = Icon as typeof Link2;
                return <span key={String(label)} className="inline-flex items-center gap-1.5 rounded-full bg-paper-2/80 px-2.5 py-1 text-[11px] text-ink-3"><Glyph size={12} />{String(label)}</span>;
              })}
            </div>
          </div>
        </div>
        <p className="mt-2.5 flex items-center gap-1.5 text-[11.5px] text-ink-4">
          <CircleAlert size={12} />所有转录与知识产物都保存在本机，模型调用走你在设置里配置的服务。
        </p>
      </div>

      <div className="mt-12 flex flex-wrap items-end justify-between gap-3 border-t border-line/70 pt-8">
        <div>
          <h2 className="title-font text-[22px] font-semibold text-ink sm:text-[25px]">最近资产</h2>
          <p className="mt-1.5 text-[13px] text-ink-3">接着上次的进度继续：播放、追问、复习或重排导图。</p>
        </div>
        <Link to="/library" className={btn('secondary', 'sm')}>全部资产 <ArrowRight size={14} /></Link>
      </div>

      {loading ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => <div key={index} className="h-[238px] skeleton rounded-[20px]" />)}
        </div>
      ) : recent.length === 0 ? (
        <div className="mt-5 flex flex-col items-center justify-center gap-3 rounded-[22px] border border-dashed border-line py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-[18px] bg-paper-2 text-brand"><Wand2 size={22} /></span>
          <p className="text-[14.5px] font-semibold text-ink">还没有任何资产</p>
          <p className="max-w-md text-[12.5px] leading-6 text-ink-3">从上面粘贴一个链接，或者直接问智搜「找几个讲解 <span className="font-semibold text-ink-2">FFmpeg</span> 的实战视频」，把结果一键导入知识库。</p>
        </div>
      ) : (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {recent.map((asset, index) => <RecentCard key={asset.id} asset={asset} index={index} />)}
        </div>
      )}

      <div className="mt-12 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { icon: ScrollText, title: '时间轴原文', body: '每句话都带时间码，点一下跳回那一帧。', hue: 'hue-transcript', to: '/library' },
          { icon: MessageCircle, title: '视频对话', body: '基于原文回答，并给出可回放的引用。', hue: 'hue-chat', to: '/library?view=chat' },
          { icon: Layers3, title: '知识卡片', body: '翻转复习，一键导出小红书竖版图。', hue: 'hue-cards', to: '/library?view=cards' },
          { icon: Network, title: '思维导图', body: '把整条视频压成一棵可展开的知识树。', hue: 'hue-map', to: '/library?view=mindmap' },
        ].map(({ icon: Icon, title, body, hue, to }, index) => (
          <motion.div key={title} {...pop(0.05 * index)}>
            <Link to={to} className={clsx('group flex h-full flex-col gap-2 rounded-[18px] bg-card/60 p-4 ring-1 ring-line-2 transition-all duration-500 [transition-timing-function:var(--ease-spring)] hover:-translate-y-0.5 hover:bg-card hover:shadow-card', hue)}>
              <span className="flex h-9 w-9 items-center justify-center rounded-[11px] hue-tile"><Icon size={16} strokeWidth={2.2} /></span>
              <p className="mt-1 text-[13.5px] font-semibold text-ink">{title}</p>
              <p className="text-[12px] leading-5 text-ink-3">{body}</p>
            </Link>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
