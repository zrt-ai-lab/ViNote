import clsx from 'clsx';
import {
  ArrowUp, BookOpenText, Brain, CornerDownRight, Database, FileSearch, Layers3, Network,
  Play, Quote, RefreshCw, ScrollText, Search, Sparkles, Square, X, Highlighter, MessagesSquare, Type,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  deleteKnowledgeThreads, getKnowledgeStats, getKnowledgeThread, listKnowledgeThreads, reindexKnowledge, searchKnowledge,
  type KnowledgeHit, type KnowledgeKind, type KnowledgeSearch, type KnowledgeSource, type KnowledgeStats, type KnowledgeThread,
} from '../api/v2';
import { streamPost } from '../api/client';
import ChatMessage, { AssistantMark } from '../components/ChatMessage';
import HistoryRail from '../components/HistoryRail';
import { toast } from '../components/toastStore';
import TrayButton from '../components/TrayButton';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { AssetCover } from '../ui/Cover';
import { EmptyState } from '../ui/EmptyState';
import { coverOf, hitHref, uid } from '../ui/knowledge';
import { spring } from '../ui/motion';
import { SegmentedTabs } from '../ui/SegmentedTabs';
import type { HueClass } from '../ui/spectrum';
import { formatClock } from '../ui/time';

type Mode = 'ask' | 'search';

const KIND: Record<KnowledgeKind, { label: string; icon: LucideIcon; hue: HueClass }> = {
  transcript: { label: '原文', icon: ScrollText, hue: 'hue-transcript' },
  card: { label: '卡片', icon: Layers3, hue: 'hue-cards' },
  mindmap: { label: '导图', icon: Network, hue: 'hue-map' },
  highlight: { label: '摘录', icon: Highlighter, hue: 'hue-export' },
  qa: { label: '问答', icon: MessagesSquare, hue: 'hue-chat' },
  title: { label: '标题', icon: Type, hue: 'hue-ink' },
};

const ASK_SUGGESTIONS = [
  '把我知识库里讲到的关键做法汇总一下',
  '这些视频里有哪些容易踩的坑？',
  '不同视频对同一个问题的说法有什么区别？',
  '帮我列一份从入门到上手的学习路线',
];


/** Mark query tokens in a snippet; overlapping CJK bigrams merge into one highlight. */
function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  const parts = useMemo(() => {
    const lower = text.toLocaleLowerCase();
    const spans: [number, number][] = [];
    terms.filter((term) => term.length > 1 || /[\u3400-\u9fff]/.test(term)).forEach((term) => {
      let from = lower.indexOf(term);
      while (from !== -1) { spans.push([from, from + term.length]); from = lower.indexOf(term, from + 1); }
    });
    spans.sort((x, y) => x[0] - y[0]);
    const merged: [number, number][] = [];
    spans.forEach(([start, end]) => {
      const last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end); else merged.push([start, end]);
    });
    const out: { text: string; hit: boolean }[] = [];
    let cursor = 0;
    merged.forEach(([start, end]) => {
      if (start > cursor) out.push({ text: text.slice(cursor, start), hit: false });
      out.push({ text: text.slice(start, end), hit: true });
      cursor = end;
    });
    if (cursor < text.length) out.push({ text: text.slice(cursor), hit: false });
    return out;
  }, [text, terms]);
  return <>{parts.map((part, index) => part.hit ? <mark key={index} className="rounded-[4px] bg-[color-mix(in_oklab,var(--color-search)_16%,transparent)] px-0.5 text-ink">{part.text}</mark> : <span key={index}>{part.text}</span>)}</>;
}

function KindBadge({ kind }: { kind: KnowledgeKind }) {
  const meta = KIND[kind] ?? KIND.transcript;
  const Icon = meta.icon;
  return <span className={clsx('hue-chip shrink-0', meta.hue)}><Icon size={11} strokeWidth={2.3} />{meta.label}</span>;
}

function TimeChip({ ms }: { ms: number | null }) {
  if (ms == null) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 font-mono text-[10.5px] font-semibold text-paper">
      <Play size={8} fill="currentColor" />{formatClock(ms)}
    </span>
  );
}


function StatsStrip({ stats, onReindex, busy }: { stats: KnowledgeStats | null; onReindex: () => void; busy: boolean }) {
  const hybrid = Boolean(stats?.embedding_model);
  const items: { label: string; value: number; hue: HueClass }[] = [
    { label: '已入库视频', value: stats?.documents ?? 0, hue: 'hue-transcript' },
    { label: '知识片段', value: stats?.chunks ?? 0, hue: 'hue-cards' },
    { label: '向量', value: stats?.vectors ?? 0, hue: 'hue-map' },
  ];
  return (
    <div className="flex flex-wrap items-stretch gap-2">
      {items.map((item) => (
        <div key={item.label} className={clsx('flex min-w-[112px] flex-col justify-center rounded-[14px] bg-card px-3.5 py-2 ring-1 ring-line-2', item.hue)}>
          <span className="text-[10.5px] font-semibold text-ink-3">{item.label}</span>
          <span className="num mt-0.5 text-[18px] font-semibold leading-6 text-ink"><AnimatedNumber value={item.value} /></span>
        </div>
      ))}
      <div className="flex min-w-[220px] flex-1 items-center gap-3 rounded-[14px] bg-card px-3.5 py-2 ring-1 ring-line-2">
        <span className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] hue-tile', hybrid ? 'hue-search' : 'hue-ink')}><Database size={15} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-semibold text-ink">{hybrid ? 'BM25 + 向量 · 混合检索' : 'BM25 关键词检索'}</span>
          <span className="block truncate text-[11px] text-ink-3">
            {stats ? stats.database + (stats.vector_backend === 'pgvector' ? ' · pgvector' : '') + (hybrid ? ' · ' + stats.embedding_model : ' · 配置向量模型后自动升级') : '正在读取…'}
          </span>
        </span>
        <button type="button" onClick={onReindex} disabled={busy} title="重建索引" aria-label="重建索引" className="btn btn-ghost btn-sm btn-icon">
          <RefreshCw size={14} className={busy ? 'animate-spin' : undefined} />
        </button>
      </div>
    </div>
  );
}

interface HitGroup { assetId: string; title: string; hits: KnowledgeHit[]; best: number }

function groupHits(hits: KnowledgeHit[]): HitGroup[] {
  const map = new Map<string, HitGroup>();
  hits.forEach((hit) => {
    const group = map.get(hit.asset_id) ?? { assetId: hit.asset_id, title: hit.asset_title, hits: [], best: 0 };
    group.hits.push(hit);
    group.best = Math.max(group.best, hit.score);
    map.set(hit.asset_id, group);
  });
  return [...map.values()].sort((a, b) => b.best - a.best);
}

function HitRow({ hit, terms, index }: { hit: KnowledgeHit; terms: string[]; index: number }) {
  return (
    <motion.li initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.03 * index }}>
      <Link to={hitHref(hit.asset_id, hit.start_ms)} className="group/hit flex gap-3 rounded-[14px] px-3 py-2.5 transition hover:bg-paper-2/70">
        <div className="flex w-[64px] shrink-0 flex-col items-start gap-1.5 pt-0.5">
          <KindBadge kind={hit.kind} />
          <TimeChip ms={hit.start_ms} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-3 text-[13px] leading-6 text-ink-2 group-hover/hit:text-ink"><HighlightText text={hit.text} terms={terms} /></p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[10.5px] text-ink-4">
            {hit.bm25_rank && <span>BM25 #{hit.bm25_rank}</span>}
            {hit.vector_rank && <span>向量 #{hit.vector_rank}{hit.similarity != null ? ' · ' + hit.similarity.toFixed(2) : ''}</span>}
            <span className="hidden text-search group-hover/hit:inline">打开这一刻 →</span>
          </p>
        </div>
      </Link>
    </motion.li>
  );
}

function SearchPanel({ initial, onQuery }: { initial: string; onQuery: (value: string) => void }) {
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<KnowledgeSearch | null>(null);
  const [loading, setLoading] = useState(() => Boolean(initial.trim()));
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);

  const run = useCallback((value: string) => {
    const query = value.trim();
    controller.current?.abort();
    if (!query) { setResult(null); setError(''); return; }
    const next = new AbortController();
    controller.current = next;
    setLoading(true); setError('');
    searchKnowledge(query, 30, next.signal)
      .then((data) => { if (!next.signal.aborted) setResult(data); })
      .catch((err: unknown) => { if (!next.signal.aborted) setError(err instanceof Error ? err.message : '检索失败'); })
      .finally(() => { if (!next.signal.aborted) setLoading(false); });
  }, []);

  useEffect(() => {
    const query = initial.trim();
    if (!query) return;
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    searchKnowledge(query, 30, next.signal)
      .then((data) => { if (!next.signal.aborted) setResult(data); })
      .catch((err: unknown) => { if (!next.signal.aborted) setError(err instanceof Error ? err.message : '检索失败'); })
      .finally(() => { if (!next.signal.aborted) setLoading(false); });
    return () => next.abort();
  }, [initial]);

  const groups = useMemo(() => groupHits(result?.hits ?? []), [result]);
  const submit = () => { onQuery(draft.trim()); run(draft); };


  return (
    <div className="mx-auto w-full max-w-[1500px] px-5 pb-28 sm:px-8 lg:px-12">
      <form onSubmit={(event) => { event.preventDefault(); submit(); }} className="prism-ring hue-search mt-2">
        <div className="relative flex items-center gap-3 rounded-[22px] bg-card px-4 py-2.5 shadow-card ring-1 ring-line">
          <Search size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
          <input
            value={draft} onChange={(event) => setDraft(event.target.value)} autoFocus
            placeholder="搜一个概念、做法或一句原话，例如：隔夜饭、tokio 调度、Pod 是什么"
            aria-label="检索知识库" className="h-11 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-4"
          />
          {draft && <button type="button" onClick={() => { setDraft(''); onQuery(''); run(''); }} aria-label="清空" className="flex h-7 w-7 items-center justify-center rounded-full text-ink-3 hover:bg-paper-2"><X size={14} /></button>}
          <button type="submit" disabled={!draft.trim() || loading} className="btn btn-brand btn-md">{loading ? <RefreshCw size={14} className="animate-spin" /> : <FileSearch size={15} />}检索</button>
        </div>
      </form>

      {error && <p role="alert" className="mt-4 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">{error}</p>}

      {result && (
        <p className="mt-5 flex flex-wrap items-center gap-2 text-[11.5px] text-ink-3">
          <span className={clsx('hue-chip', result.mode === 'hybrid' ? 'hue-search' : 'hue-ink')}>{result.mode === 'hybrid' ? '混合检索' : '关键词检索'}</span>
          <span>{result.hits.length} 个片段 · 来自 {groups.length} 条视频 · {result.elapsed_ms} ms</span>
          {result.terms.length > 0 && <span className="font-mono text-ink-4">词项：{result.terms.slice(0, 10).join(' / ')}</span>}
        </p>
      )}

      {!result && !loading && (
        <div className="mt-6 rounded-[22px] border border-dashed border-line bg-card/40">
          <EmptyState icon={FileSearch} hue="hue-search" title="跨视频检索每一句原话"
            description="原文、知识卡片、思维导图、摘录和问答记录都会进入索引。命中后点一下，直接跳到那条视频的那一秒。" />
        </div>
      )}

      {result && result.hits.length === 0 && (
        <div className="mt-6 rounded-[22px] border border-dashed border-line bg-card/40">
          <EmptyState icon={Search} hue="hue-search" title="没有找到相关内容" description="换个说法试试，或者先导入更多视频。" />
        </div>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <AnimatePresence mode="popLayout">
          {groups.map((group, groupIndex) => {
            const first = group.hits[0];
            return (
              <motion.section key={group.assetId} layout initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ ...spring.bouncy, delay: 0.04 * groupIndex }}
                className="overflow-hidden rounded-[20px] bg-card shadow-card ring-1 ring-line">
                <Link to={hitHref(group.assetId, null)} className="group flex items-center gap-3 border-b border-line-2 p-3">
                  <AssetCover asset={coverOf(first)} compact className="h-12 w-[84px] shrink-0 rounded-[10px] ring-1 ring-black/5" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-1 text-[13.5px] font-semibold text-ink group-hover:text-brand">{group.title}</span>
                    <span className="mt-0.5 block text-[11px] text-ink-3">{group.hits.length} 处命中</span>
                  </span>
                  <span className="num shrink-0 rounded-full bg-paper-2 px-2 py-0.5 font-mono text-[10.5px] text-ink-3">#{groupIndex + 1}</span>
                </Link>
                <ul className="p-1.5">
                  {group.hits.slice(0, 4).map((hit, index) => <HitRow key={hit.id} hit={hit} terms={result?.terms ?? []} index={index} />)}
                </ul>
              </motion.section>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}


interface AskMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: KnowledgeSource[];
  citations?: KnowledgeSource[];
  streaming?: boolean;
  error?: string;
}

interface AskEvent { type?: 'sources' | 'delta' | 'done' | 'error'; content?: string; answer?: string; sources?: KnowledgeSource[]; citations?: KnowledgeSource[] }

function sourceGroups(sources: KnowledgeSource[]) {
  const map = new Map<string, { assetId: string; title: string; cover: ReturnType<typeof coverOf>; items: KnowledgeSource[] }>();
  sources.forEach((source) => {
    const group = map.get(source.asset_id) ?? { assetId: source.asset_id, title: source.asset_title, cover: coverOf(source), items: [] };
    group.items.push(source);
    map.set(source.asset_id, group);
  });
  return [...map.values()];
}

/** Retrieval runs before the answer, so it renders above the answer. */
function RetrievalBlock({ sources, done }: { sources: KnowledgeSource[]; done: boolean }) {
  const [open, setOpen] = useState(false);
  const groups = sourceGroups(sources);
  return (
    <div className="mb-3 overflow-hidden rounded-[16px] bg-paper-2/60 ring-1 ring-line-2">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex w-full items-center gap-2.5 px-3 py-2 text-left">
        <span className="flex h-6 w-6 items-center justify-center rounded-[8px] hue-search hue-tile"><Brain size={13} /></span>
        <span className="flex-1 text-[12.5px] font-semibold text-ink-2">
          检索到 {sources.length} 条资料 · 来自 {groups.length} 条视频{done ? '' : '，正在作答'}
        </span>
        <span className="flex -space-x-2">
          {groups.slice(0, 4).map((group) => (
            <AssetCover key={group.assetId} asset={group.cover} compact className="h-6 w-9 rounded-[6px] ring-2 ring-paper-2" />
          ))}
        </span>
        <CornerDownRight size={13} className={clsx('text-ink-4 transition-transform', open && 'rotate-90')} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring.soft} className="overflow-hidden">
            <ul className="space-y-1 px-3 pb-3">
              {sources.map((source) => (
                <li key={source.label} className="flex gap-2 text-[12px] leading-5 text-ink-3">
                  <span className="w-7 shrink-0 font-mono text-[10.5px] font-semibold text-ink-4">{source.label}</span>
                  <span className="min-w-0 flex-1 truncate"><b className="font-semibold text-ink-2">{source.asset_title.slice(0, 22)}</b> · {source.quote}</span>
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function CitedSources({ citations }: { citations: KnowledgeSource[] }) {
  const groups = sourceGroups(citations);
  return (
    <section className="mt-4" aria-label="引用来源">
      <p className="eyebrow mb-2 flex items-center gap-1.5"><Quote size={11} />引用来源</p>
      <div className="grid gap-2 md:grid-cols-2">
        {groups.map((group, index) => (
          <motion.div key={group.assetId} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.bouncy, delay: 0.05 * index }}
            className="rounded-[16px] bg-card p-3 ring-1 ring-line transition hover:shadow-card">
            <Link to={hitHref(group.assetId, null)} className="flex items-center gap-2.5">
              <AssetCover asset={group.cover} compact className="h-9 w-14 shrink-0 rounded-[8px]" />
              <span className="line-clamp-2 text-[12.5px] font-semibold leading-5 text-ink hover:text-brand">{group.title}</span>
            </Link>
            <div className="mt-2 space-y-1">
              {group.items.map((item) => (
                <Link key={item.label} to={hitHref(item.asset_id, item.start_ms)} className="group flex items-start gap-2 rounded-[10px] px-1.5 py-1 transition hover:bg-paper-2">
                  <span className="mt-0.5 shrink-0">{item.start_ms != null ? <TimeChip ms={item.start_ms} /> : <KindBadge kind={item.kind} />}</span>
                  <span className="line-clamp-2 text-[11.5px] leading-5 text-ink-3 group-hover:text-ink-2">{item.quote}</span>
                </Link>
              ))}
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  );
}


function toMessages(thread: KnowledgeThread): AskMessage[] {
  return (thread.messages ?? []).map((message, index) => ({
    id: thread.id + '-' + index, role: message.role, content: message.content,
    citations: message.role === 'assistant' ? message.citations : undefined,
  }));
}

/** One conversation. Mounted per session so switching records never keeps stale messages. */
function AskPanel({ initialThreadId, onThread, onSaved, ready }: { initialThreadId: string | null; onThread: (id: string) => void; onSaved: () => void; ready: boolean }) {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<AskMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [loadError, setLoadError] = useState('');
  const stream = useRef<AbortController | null>(null);
  const local = useRef<string | null>(initialThreadId);
  const scroller = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!initialThreadId) return;
    const controller = new AbortController();
    getKnowledgeThread(initialThreadId, controller.signal)
      .then((thread) => { if (!controller.signal.aborted) setMessages(toMessages(thread)); })
      .catch((err: unknown) => { if (!controller.signal.aborted) setLoadError(err instanceof Error ? err.message : '加载失败'); });
    return () => controller.abort();
  }, [initialThreadId]);

  useEffect(() => () => stream.current?.abort(), []);

  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTo({ top: element.scrollHeight, behavior: streaming ? 'auto' : 'smooth' });
  }, [messages, streaming]);

  const update = useCallback((id: string, change: (message: AskMessage) => AskMessage) => {
    setMessages((current) => current.map((message) => (message.id === id ? change(message) : message)));
  }, []);


  const send = (value: string) => {
    const question = value.trim();
    if (!question || streaming || !ready) return;
    const id = local.current ?? uid('kb');
    local.current = id;
    onThread(id);
    const answerId = uid('answer');
    const questionId = uid('question');
    setMessages((current) => [...current, { id: questionId, role: 'user', content: question }, { id: answerId, role: 'assistant', content: '', streaming: true }]);
    setDraft('');
    setStreaming(true);
    let settled = false;
    stream.current = streamPost('/api/v2/knowledge/ask/stream', { question, thread_id: id }, (raw) => {
      const event = raw as AskEvent;
      if (event.type === 'sources' && event.sources) update(answerId, (message) => ({ ...message, sources: event.sources }));
      else if (event.type === 'delta' && event.content) update(answerId, (message) => ({ ...message, content: message.content + event.content }));
      else if (event.type === 'done') {
        settled = true;
        update(answerId, (message) => ({ ...message, content: event.answer ?? message.content, citations: event.citations ?? [], streaming: false }));
        setStreaming(false); onSaved();
      } else if (event.type === 'error') {
        settled = true;
        update(answerId, (message) => ({ ...message, streaming: false, error: event.content || '问答失败' }));
        setStreaming(false);
      }
    }, () => {
      if (!settled) { update(answerId, (message) => ({ ...message, streaming: false, error: message.error ?? '回答中断，请重试。' })); setStreaming(false); }
    }, (err) => {
      update(answerId, (message) => ({ ...message, streaming: false, error: err.message }));
      setStreaming(false);
    });
  };

  const stop = () => {
    stream.current?.abort(); stream.current = null; setStreaming(false);
    setMessages((current) => current.map((message) => (message.streaming ? { ...message, streaming: false, error: message.content ? undefined : '已停止' } : message)));
  };

  const chipMap = (message: AskMessage): Record<string, number> | undefined => {
    const list = message.citations?.length ? message.citations : message.sources;
    if (!list?.length) return undefined;
    return Object.fromEntries(list.map((item) => [item.label, item.start_ms ?? 0]));
  };
  const chipText = (message: AskMessage) => (label: string) => {
    const pool = (message.citations?.length ? message.citations : message.sources) ?? [];
    const item = pool.find((source) => source.label === label);
    if (!item) return label;
    const index = sourceGroups(pool).findIndex((group) => group.assetId === item.asset_id) + 1;
    return (index ? '视频' + index + ' ' : '') + (item.start_ms != null ? formatClock(item.start_ms) : KIND[item.kind]?.label ?? '');
  };
  const chipOpen = (message: AskMessage) => (label: string) => {
    const item = (message.citations?.length ? message.citations : message.sources)?.find((source) => source.label === label);
    if (item) navigate(hitHref(item.asset_id, item.start_ms));
  };

  const empty = messages.length === 0;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[980px] px-5 pb-10 pt-6 sm:px-8">
          {loadError && <p role="alert" className="mb-4 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_10%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">{loadError}</p>}
          {empty ? (
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} className="flex flex-col items-center pt-[8vh] text-center">
              <AssistantMark className="h-14 w-14 scale-125" />
              <h2 className="title-font mt-6 text-[24px] font-semibold text-ink">问你攒下的所有视频</h2>
              <p className="mt-2 max-w-lg text-[13.5px] leading-6 text-ink-3">先在整个知识库里检索相关片段，再由模型综合作答；每个结论都能点回原视频的那一秒。</p>
              <div className="mt-8 grid w-full max-w-2xl gap-2 sm:grid-cols-2">
                {ASK_SUGGESTIONS.map((item, index) => (
                  <motion.button key={item} type="button" onClick={() => send(item)} disabled={!ready} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.bouncy, delay: 0.05 * index }}
                    className="group flex items-center gap-2.5 rounded-[16px] bg-card px-4 py-3 text-left text-[13px] text-ink-2 ring-1 ring-line transition hover:-translate-y-0.5 hover:text-ink hover:shadow-card disabled:opacity-50">
                    <Sparkles size={14} className="shrink-0 text-chat" />{item}
                  </motion.button>
                ))}
              </div>
              {!ready && <p className="mt-6 text-[12px] text-warning">还没有配置大模型，<Link to="/settings" className="font-semibold underline">去设置</Link>后即可问答；检索不需要模型。</p>}
            </motion.div>
          ) : (
            <div className="space-y-7">
              {messages.map((message) => (
                <motion.div key={message.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft}>
                  <ChatMessage
                    role={message.role} content={message.content} isStreaming={message.streaming}
                    streamingLabel={message.sources ? '正在综合 ' + message.sources.length + ' 条资料作答…' : '正在检索知识库…'}
                    citations={message.role === 'assistant' ? chipMap(message) : undefined}
                    citeText={chipText(message)} onCite={chipOpen(message)}
                    beforeContent={message.role === 'assistant' && message.sources?.length ? <RetrievalBlock sources={message.sources} done={!message.streaming} /> : undefined}
                  >
                    {message.error && <p role="alert" className="mt-2 rounded-[10px] bg-[color-mix(in_oklab,var(--color-danger)_9%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">{message.error}</p>}
                    {!message.streaming && message.citations && message.citations.length > 0 && <CitedSources citations={message.citations} />}
                  </ChatMessage>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </div>


      <div className="border-t border-line/60 bg-paper/80 backdrop-blur-xl">
        <form onSubmit={(event) => { event.preventDefault(); send(draft); }} className="mx-auto w-full max-w-[980px] px-5 py-3 sm:px-8">
          <div className="prism-ring hue-chat">
            <div className="flex items-end gap-2 rounded-[20px] bg-card p-2 pl-4 shadow-card ring-1 ring-line">
              <textarea
                rows={1} value={draft} maxLength={4000}
                onChange={(event) => { setDraft(event.target.value); event.target.style.height = 'auto'; event.target.style.height = Math.min(event.target.scrollHeight, 180) + 'px'; }}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(draft); } }}
                placeholder={ready ? '问整个知识库，例如：这几条视频都提到了哪些关键步骤？' : '配置大模型后即可问答'}
                aria-label="向知识库提问" disabled={!ready}
                className="max-h-[180px] min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[14px] leading-6 text-ink outline-none placeholder:text-ink-4"
              />
              {streaming
                ? <button type="button" onClick={stop} aria-label="停止" className="btn btn-secondary btn-md btn-icon"><Square size={13} fill="currentColor" /></button>
                : <button type="submit" disabled={!draft.trim() || !ready} aria-label="发送" className="btn btn-primary btn-md btn-icon"><ArrowUp size={16} strokeWidth={2.5} /></button>}
            </div>
          </div>
          <p className="mt-1.5 text-center text-[10.5px] text-ink-4">回答只依据你知识库里的内容 · Enter 发送，Shift + Enter 换行</p>
        </form>
      </div>
    </div>
  );
}

function HeaderTabs({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) {
  return (
    <SegmentedTabs<Mode>
      layoutId="kb-mode" value={mode} onChange={onMode} ariaLabel="知识库模式"
      items={[{ key: 'ask', label: '问答', icon: MessagesSquare, hue: 'hue-chat' }, { key: 'search', label: '检索', icon: FileSearch, hue: 'hue-search' }]}
    />
  );
}

export default function Knowledge() {
  const [params, setParams] = useSearchParams();
  const mode: Mode = params.get('mode') === 'search' ? 'search' : 'ask';
  const threadId = params.get('thread');
  const query = params.get('q') ?? '';
  const [stats, setStats] = useState<KnowledgeStats | null>(null);
  const [threads, setThreads] = useState<KnowledgeThread[]>([]);
  const [reindexing, setReindexing] = useState(false);
  const [ready, setReady] = useState(true);
  const [session, setSession] = useState<{ epoch: number; threadId: string | null }>({ epoch: 0, threadId });

  const loadStats = useCallback(() => { getKnowledgeStats().then(setStats).catch(() => undefined); }, []);
  const loadThreads = useCallback(() => { listKnowledgeThreads().then(setThreads).catch(() => undefined); }, []);
  useEffect(() => {
    loadStats(); loadThreads();
    fetch('/health').then((res) => res.json()).then((body: { openai_configured?: boolean }) => setReady(Boolean(body.openai_configured))).catch(() => undefined);
  }, [loadStats, loadThreads]);

  const patch = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([key, value]) => { if (value) next.set(key, value); else next.delete(key); });
    setParams(next, { replace: true });
  };

  /** Remount the conversation panel for a different record without touching the URL twice. */
  const openSession = (id: string | null) => {
    setSession((current) => ({ epoch: current.epoch + 1, threadId: id }));
    patch({ thread: id });
  };

  const reindex = async () => {
    setReindexing(true);
    try {
      const result = await reindexKnowledge();
      toast(result.indexed ? '已更新 ' + result.indexed + ' 条视频的索引' : '索引已是最新', 'success');
      loadStats();
    } catch (err) {
      toast(err instanceof Error ? err.message : '重建索引失败', 'error');
    } finally { setReindexing(false); }
  };

  const remove = async (ids: string[] | null) => {
    try {
      const { deleted } = await deleteKnowledgeThreads(ids);
      toast(ids === null ? '已清空全部 ' + deleted + ' 条问答' : '已删除 ' + deleted + ' 条问答', 'success');
      setThreads((current) => (ids === null ? [] : current.filter((item) => !ids.includes(item.id))));
      const current = session.threadId ?? threadId;
      if (current && (ids === null || ids.includes(current))) openSession(null);
      loadStats();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error');
      loadThreads();
    }
  };
  const historyItems = useMemo(() => threads.map((item) => ({ id: item.id, title: item.title, updated_at: item.updated_at, meta: item.turns ? item.turns + ' 轮' : undefined })), [threads]);

  const header: ReactNode = (
    <header className="border-b border-line/60 bg-paper/70 px-5 py-5 backdrop-blur-xl sm:px-8 lg:px-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[12px] font-semibold text-ink-3"><span className="hue-dot hue-chat" />KNOWLEDGE · RAG</p>
          <h1 className="title-font mt-2 flex items-center gap-2.5 text-[28px] font-semibold leading-tight text-ink"><BookOpenText size={24} className="text-chat" />知识问答</h1>
          <p className="mt-1.5 max-w-2xl text-[13px] leading-6 text-ink-2">把导入过的所有视频当成一个知识库：跨视频检索原话，或者直接提问，回答附带可回放的出处。</p>
        </div>
        <div className="flex items-center gap-2">
          <TrayButton />
          <HeaderTabs mode={mode} onMode={(next) => patch({ mode: next === 'ask' ? null : next })} />
        </div>
      </div>
      <div className="mt-4"><StatsStrip stats={stats} onReindex={() => void reindex()} busy={reindexing} /></div>
    </header>
  );

  if (mode === 'search') {
    return (
      <div className="min-h-dvh">
        {header}
        <div className="pt-5"><SearchPanel key="search" initial={query} onQuery={(value) => patch({ q: value || null })} /></div>
      </div>
    );
  }
  return (
    <div className="flex app-viewport-h min-h-[560px] flex-col lg:h-dvh">
      {header}
      <div className="flex min-h-0 flex-1">
        <HistoryRail
          items={historyItems} current={threadId} label="问答记录" newLabel="新问答" emptyText="还没有问答记录" pillId="kb-thread-pill" width="w-[260px]"
          footer="每次回答都从你的视频里检索资料，并标出出处。" onNew={() => openSession(null)} onOpen={openSession} onDelete={remove}
        />
        <AskPanel key={session.epoch} initialThreadId={session.threadId} ready={ready} onThread={(id) => patch({ thread: id })} onSaved={() => { loadThreads(); loadStats(); }} />
      </div>
    </div>
  );
}

