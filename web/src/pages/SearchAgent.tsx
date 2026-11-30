import clsx from 'clsx';
import {
  AlertCircle, ArrowUp, Brain, ChevronDown, CircleCheck, History, MessageSquarePlus, Search, Square, Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { fetchJSON, HttpError, streamPost } from '../api/client';
import { createAsset, deleteSearchSessions, listSearchSessions } from '../api/v2';
import ChatMessage, { AssistantMark } from '../components/ChatMessage';
import HistoryRail from '../components/HistoryRail';
import MarkdownRenderer from '../components/MarkdownRenderer';
import { toast } from '../components/toastStore';
import type { AgentVideo } from '../types';
import { PlatformGlyph } from '../ui/Cover';
import { flyToTray, notifyAssetsChanged, openTray, refreshTray } from '../ui/events';
import { spring } from '../ui/motion';
import TrayButton from '../components/TrayButton';
import { useAssets } from '../ui/useAssets';
import { videoKey } from '../ui/videoKey';
import {
  createSearchSessionId,
  getLegacySearchSessionId,
  getSearchSessionUrl,
  readSearchRoute,
  rememberSearchSessionId,
  restoreSearchMessages,
  type SearchSessionSnapshot,
} from './searchAgentSession';
import SearchTurnResults from './SearchTurnResults';

type Imported = NonNullable<SearchSessionSnapshot['messages'][number]['imported']>;
type Turn = {
  id: string; role: 'user' | 'assistant'; content: string; timestamp?: Date; finishedAt?: Date;
  videos?: AgentVideo[]; imports?: Imported[]; thinking?: string[]; error?: string; streaming?: boolean;
  cardImports?: Record<number, string>;
  videoStart?: number;
};
type SearchEvent = { type?: string; content?: string; data?: Partial<Imported> & { videos?: AgentVideo[]; start?: number; duplicate?: boolean } };
type SessionItem = { session_id: string; title: string; updated_at?: string };

const SUGGESTIONS = [
  { title: '找几个适合入门 RAG 的中文教程', hint: '对比难度和时长，给出观看顺序' },
  { title: '推荐讲解 Go 并发的实战视频', hint: 'B 站 + YouTube 一起找' },
  { title: '在 YouTube 上搜索摄影构图教程', hint: '只看 YouTube 的结果' },
  { title: '找 3 个 10 分钟以内的 Docker 入门视频', hint: '短视频快速上手' },
];
const newId = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
const SEARCH_STEP = /^正在搜索「(.+)」：(\w+)，第 (\d+) 页$/;
const PLATFORM_ERROR = /^(youtube|bilibili)：(.+)$/;
const STATUS_STEP = /^(正在准备|正在连接|正在开始|正在执行|正在调用|视频搜索已返回|视频导入任务已提交|搜索工具已返回|搜索步骤已完成|第 \d+ 步已完成)/;
const PLATFORM_LABEL: Record<string, string> = { all: 'B 站 + YouTube', bilibili: 'B 站', youtube: 'YouTube' };

type Step =
  | { kind: 'search'; query: string; platform: string; page: string }
  | { kind: 'error'; platform: string; message: string }
  | { kind: 'status'; text: string }
  | { kind: 'thought'; text: string };

function classify(step: string): Step {
  const search = step.match(SEARCH_STEP);
  if (search) return { kind: 'search', query: search[1], platform: search[2], page: search[3] };
  const error = step.match(PLATFORM_ERROR);
  if (error) return { kind: 'error', platform: error[1], message: error[2] };
  if (STATUS_STEP.test(step)) return { kind: 'status', text: step };
  return { kind: 'thought', text: step };
}

function addImport(turn: Turn, result: Imported): Turn {
  const previous = turn.imports ?? [];
  return previous.some((item) => item.job_id === result.job_id && item.asset_id === result.asset_id)
    ? turn : { ...turn, imports: [...previous, result] };
}

function seconds(turn: Turn): string | null {
  if (!turn.timestamp || !turn.finishedAt) return null;
  const value = (turn.finishedAt.getTime() - turn.timestamp.getTime()) / 1000;
  return value > 0 ? (value < 10 ? value.toFixed(1) : Math.round(value)) + ' 秒' : null;
}

function ThinkingBlock({ turn, open, onToggle }: { turn: Turn; open: boolean; onToggle: () => void }) {
  const steps = (turn.thinking ?? []).map(classify);
  const items = steps.filter((step) => step.kind !== 'status');
  const status = [...steps].reverse().find((step) => step.kind === 'status');
  const live = Boolean(turn.streaming) && !turn.content;
  if (!items.length && !live) return null;
  const took = seconds(turn);
  return (
    <div className="mb-3 hue-chat">
      <button
        type="button" onClick={onToggle} aria-expanded={open}
        className="group flex w-full items-center gap-2.5 rounded-[14px] bg-[color-mix(in_oklab,var(--color-chat)_6%,var(--color-card))] px-3 py-2 text-left ring-1 ring-[color-mix(in_oklab,var(--color-chat)_14%,transparent)] transition hover:ring-[color-mix(in_oklab,var(--color-chat)_30%,transparent)]"
      >
        <span className={clsx('flex h-6 w-6 items-center justify-center rounded-[8px] bg-card text-chat shadow-[0_1px_2px_rgb(23_26_33/0.06)]', live && 'animate-breathe')}>
          {live ? <Brain size={13} /> : <CircleCheck size={13} />}
        </span>
        <span className={clsx('min-w-0 flex-1 truncate text-[12.5px] font-semibold', live ? 'shimmer-text' : 'text-ink-2')}>
          {live ? (status?.kind === 'status' ? status.text : '正在思考…') : '思考过程'}
        </span>
        {items.length > 0 && <span className="rounded-full bg-card px-2 py-0.5 text-[10.5px] font-semibold text-chat">{items.length} 步</span>}
        {took && <span className="text-[10.5px] text-ink-4">用时 {took}</span>}
        <ChevronDown size={14} className={clsx('text-ink-4 transition-transform duration-300', open && 'rotate-180')} />
      </button>
      <AnimatePresence initial={false}>
        {open && items.length > 0 && (
          <motion.ol
            initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={spring.soft} className="mt-2 overflow-hidden rounded-[14px] bg-card/60 px-3 py-2.5 ring-1 ring-line-2"
          >
            {items.map((step, index) => (
              <motion.li
                key={index} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.03 * index }}
                className="flex gap-3"
              >
                <span className="flex w-5 shrink-0 flex-col items-center">
                  <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--color-chat)_10%,var(--color-card))] text-[10px] font-bold text-chat ring-1 ring-[color-mix(in_oklab,var(--color-chat)_22%,transparent)]">{index + 1}</span>
                  {index < items.length - 1 && <span className="mt-1 w-px flex-1 bg-[color-mix(in_oklab,var(--color-chat)_16%,transparent)]" />}
                </span>
                <div className={clsx('min-w-0 flex-1 pb-3 pt-0.5', index === items.length - 1 && 'pb-0')}>
                  {step.kind === 'search' && (
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] leading-5 text-ink-2">
                      <span className="inline-flex items-center gap-1 font-semibold text-ink-3"><Search size={12} className="text-chat" />搜索</span>
                      <span className="rounded-[7px] bg-paper-2 px-1.5 py-0.5 font-semibold text-ink">{step.query}</span>
                      <span className="inline-flex items-center gap-1 text-ink-4">
                        {step.platform !== 'all' && <PlatformGlyph platform={step.platform === 'youtube' ? 'youtube' : 'bilibili'} size={11} />}
                        {PLATFORM_LABEL[step.platform] ?? step.platform} · 第 {step.page} 页
                      </span>
                    </p>
                  )}
                  {step.kind === 'error' && <p className="text-[12.5px] leading-5 text-danger">{PLATFORM_LABEL[step.platform] ?? step.platform}：{step.message}</p>}
                  {step.kind === 'thought' && <MarkdownRenderer content={step.text} className="!text-[12.5px] !leading-6 text-ink-3" />}
                </div>
              </motion.li>
            ))}
          </motion.ol>
        )}
      </AnimatePresence>
    </div>
  );
}

function Orbit() {
  const planets: { platform: 'bilibili' | 'youtube'; angle: number; radius: number; tint: string }[] = [
    { platform: 'bilibili', angle: 0, radius: 74, tint: 'var(--color-bili)' },
    { platform: 'youtube', angle: 180, radius: 74, tint: 'var(--color-youtube)' },
  ];
  return (
    <div className="relative mx-auto h-[190px] w-[190px]" aria-hidden="true">
      <span className="absolute inset-[8px] rounded-full border border-dashed border-line" />
      <span className="absolute inset-[44px] rounded-full border border-line-2" />
      <span className="absolute inset-[60px] rounded-full bg-[radial-gradient(circle,rgb(116_103_230/0.18),transparent_70%)]" />
      <motion.div className="absolute inset-0" animate={{ rotate: 360 }} transition={{ duration: 28, repeat: Infinity, ease: 'linear' }}>
        {planets.map((planet) => {
          const radians = (planet.angle * Math.PI) / 180;
          return (
            <motion.span
              key={planet.platform}
              className="absolute flex h-10 w-10 items-center justify-center rounded-[13px] bg-card shadow-card ring-1 ring-line"
              style={{ left: 95 + Math.cos(radians) * planet.radius - 20, top: 95 + Math.sin(radians) * planet.radius - 20, color: planet.tint }}
              animate={{ rotate: -360 }} transition={{ duration: 28, repeat: Infinity, ease: 'linear' }}
            >
              <PlatformGlyph platform={planet.platform} size={18} />
            </motion.span>
          );
        })}
      </motion.div>
      <motion.span
        className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[20px] bg-ink text-paper shadow-lift"
        animate={{ y: [0, -5, 0] }} transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
      >
        <Search size={24} strokeWidth={2.2} />
      </motion.span>
    </div>
  );
}

function EmptyHero({ onPick, disabled }: { onPick: (text: string) => void; disabled: boolean }) {
  return (
    <div className="my-auto flex flex-col items-center py-10 text-center">
      <Orbit />
      <motion.h2 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.05 }} className="title-font mt-6 text-[24px] font-semibold leading-tight text-ink sm:text-[28px]">
        说出你想学的，我去全网帮你挑视频
      </motion.h2>
      <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.1 }} className="mt-2.5 max-w-lg text-[13.5px] leading-6 text-ink-3">
        同时搜索 B 站和 YouTube，按难度、时长和口碑给出推荐。看中哪个，一键导入知识库，转录、卡片和导图在后台自动完成。
      </motion.p>
      <div className="mt-8 grid w-full max-w-2xl gap-2.5 sm:grid-cols-2">
        {SUGGESTIONS.map((item, index) => (
          <motion.button
            key={item.title} type="button" disabled={disabled} onClick={() => onPick(item.title)}
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.bouncy, delay: 0.12 + index * 0.05 }}
            className="group flex items-start gap-3 rounded-[16px] bg-card p-3.5 text-left shadow-card ring-1 ring-line transition hover:-translate-y-0.5 hover:shadow-lift disabled:opacity-60"
          >
            <span className="hue-tile hue-chat mt-0.5 h-8 w-8 rounded-[10px]"><Search size={14} /></span>
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-ink">{item.title}</span>
              <span className="mt-0.5 block text-[11.5px] text-ink-3">{item.hint}</span>
            </span>
          </motion.button>
        ))}
      </div>
    </div>
  );
}

function SearchAgentConversation({ sessionId, ask }: { sessionId: string; ask: string | null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const endpoint = '/api/v2/search/sessions/' + encodeURIComponent(sessionId);
  const { assets } = useAssets();
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [latestId, setLatestId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [restoreError, setRestoreError] = useState('');
  const [sending, setSending] = useState(false);
  const [importing, setImporting] = useState<{ turn: string; index: number } | null>(null);
  const [thinkingOpen, setThinkingOpen] = useState<Record<string, boolean>>({});
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [recentSessions, setRecentSessions] = useState<SessionItem[]>([]);
  const [currentTitle, setCurrentTitle] = useState('新对话');
  const stream = useRef<AbortController | null>(null);
  const pendingImport = useRef<AbortController | null>(null);
  const pendingClear = useRef<AbortController | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const transcriptContent = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const consumedAsk = useRef<string | null>(null);
  const legacySessionId = useMemo(() => getLegacySearchSessionId(), []);
  const library = useMemo(() => {
    const map = new Map<string, string>();
    assets.forEach((asset) => { const key = videoKey(asset.source_uri); if (key && !map.has(key)) map.set(key, asset.id); });
    return map;
  }, [assets]);

  const refreshSessionList = useCallback(() => {
    void listSearchSessions(200).then(setRecentSessions).catch(() => undefined);
  }, []);

  useEffect(() => {
    rememberSearchSessionId(sessionId);
    refreshSessionList();
  }, [refreshSessionList, sessionId]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchJSON<SearchSessionSnapshot>(endpoint, { signal: ctrl.signal }).then((snapshot) => {
      if (ctrl.signal.aborted) return;
      if (snapshot.session_id !== sessionId) throw new Error('返回的会话与当前地址不一致');
      setCurrentTitle(snapshot.title || '新对话');
      const restored = restoreSearchMessages(snapshot);
      const owner = restored.filter((turn) => turn.allVideos !== undefined).at(-1);
      const videos = owner?.allVideos;
      if (owner && videos && videos.length === snapshot.videos.length && videos.every((video, index) => video.url === snapshot.videos[index].url)) setLatestId(owner.id);
      setTurns(restored.map((turn) => ({ id: turn.id, role: turn.role, content: turn.content, timestamp: turn.timestamp, thinking: turn.thinking, videos: turn.allVideos, videoStart: turn.videoStart, imports: turn.imported?.asset_id ? [turn.imported] : undefined })));
    }).catch((error: Error) => { if (!ctrl.signal.aborted) setRestoreError(error.message); }).finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => { ctrl.abort(); stream.current?.abort(); pendingImport.current?.abort(); pendingClear.current?.abort(); };
  }, [endpoint, sessionId]);

  useLayoutEffect(() => {
    const el = transcript.current;
    const content = transcriptContent.current;
    if (!el || !content) return;
    // The empty hero is a landing page, not a transcript: only follow once a conversation exists.
    const scroll = () => { if (follow.current && content.querySelector('article')) el.scrollTop = el.scrollHeight; };
    const observer = new ResizeObserver(scroll);
    observer.observe(content); observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!confirmClear) return undefined;
    const timer = window.setTimeout(() => setConfirmClear(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  const update = useCallback((id: string, fn: (turn: Turn) => Turn) => setTurns((previous) => previous.map((turn) => turn.id === id ? fn(turn) : turn)), []);

  const resizeComposer = () => {
    const element = composer.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = Math.min(180, element.scrollHeight) + 'px';
  };

  const send = useCallback((queryOverride?: string) => {
    const query = (queryOverride ?? draft).trim();
    if (!query || query.length > 8000 || loading || restoreError || clearing || stream.current || pendingImport.current || pendingClear.current) return;
    rememberSearchSessionId(sessionId);
    if (!turns.length) setCurrentTitle(query.split(/[。！？!?\n]/, 1)[0].trim().slice(0, 80) + (query.length > 80 ? '…' : ''));
    follow.current = true;
    const id = newId(); const timestamp = new Date();
    setTurns((previous) => [...previous, { id: newId(), role: 'user', content: query, timestamp }, { id, role: 'assistant', content: '', streaming: true, timestamp }]);
    setDraft(''); setSending(true);
    window.requestAnimationFrame(resizeComposer);
    let ended = false;
    const finish = (error?: string) => {
      stream.current = null; setSending(false);
      update(id, (turn) => ({ ...turn, streaming: false, finishedAt: new Date(), error: error ?? turn.error }));
      refreshSessionList();
    };
    stream.current = streamPost(endpoint + '/messages', { message: query }, (raw) => {
      const { type, content, data } = raw as SearchEvent;
      if (type === 'video_list' && Array.isArray(data?.videos)) { setLatestId(id); update(id, (turn) => ({ ...turn, videos: data.videos, videoStart: typeof data.start === 'number' ? data.start : 0, cardImports: turn.cardImports ?? {} })); }
      else if (type === 'text_chunk' && content) update(id, (turn) => ({ ...turn, content: turn.content + content }));
      else if (type === 'text_reset') update(id, (turn) => ({ ...turn, content: '', thinking: content ? [...(turn.thinking ?? []), content] : turn.thinking }));
      else if (type === 'thinking' && content) update(id, (turn) => ({ ...turn, thinking: [...(turn.thinking ?? []), content] }));
      else if (type === 'asset_imported' && data?.asset_id) {
        const result: Imported = { asset_id: data.asset_id, job_id: data.job_id ?? '', title: data.title || '搜索结果' };
        setTurns((previous) => previous.map((turn) => {
          if (turn.id !== id) return turn;
          const index = turn.videos?.findIndex((video) => video.title === result.title) ?? -1;
          const next = addImport(turn, result);
          if (index >= 0) {
            window.requestAnimationFrame(() => flyToTray(document.querySelector('[data-result-card="' + id + '-' + index + '"]'), { label: result.title }));
            return { ...next, cardImports: { ...(next.cardImports ?? {}), [index]: result.asset_id } };
          }
          window.requestAnimationFrame(() => flyToTray(composer.current, { label: result.title }));
          return next;
        }));
        notifyAssetsChanged(); refreshTray();
      }
      else if (type === 'error' || type === 'cancelled') { ended = true; update(id, (turn) => ({ ...turn, streaming: false, error: content || (type === 'error' ? '搜索失败' : '搜索已取消') })); }
      else if (type === 'done') ended = true;
    }, () => finish(ended ? undefined : '连接已中断，回复可能不完整。'), (error) => finish(error.message));
  }, [draft, endpoint, loading, restoreError, clearing, refreshSessionList, sessionId, turns.length, update]);

  const stop = () => {
    if (!stream.current) return;
    stream.current.abort(); stream.current = null; setSending(false);
    setTurns((previous) => previous.map((turn) => turn.streaming ? { ...turn, streaming: false, finishedAt: new Date(), error: turn.content ? turn.error : '已停止生成' } : turn));
    refreshSessionList();
  };

  useEffect(() => {
    if (!ask || loading || restoreError || clearing || consumedAsk.current === ask) return;
    consumedAsk.current = ask;
    const params = new URLSearchParams(location.search);
    params.delete('ask');
    navigate({ search: params.toString(), hash: location.hash }, { replace: true });
    if (!turns.some((turn) => turn.role === 'user' && turn.content.trim() === ask)) send(ask);
  }, [ask, clearing, loading, location, navigate, restoreError, send, turns]);

  const importVideo = async (turn: Turn, index: number, card: HTMLElement | null, cover?: string) => {
    const video = turn.videos?.[index];
    if (!video?.url || stream.current || pendingImport.current || pendingClear.current) return;
    const latest = latestId === turn.id;
    const ctrl = new AbortController(); pendingImport.current = ctrl;
    setImporting({ turn: turn.id, index });
    try {
      let assetId = '';
      let duplicate = false;
      if (latest) {
        const result = await fetchJSON<Imported & { duplicate?: boolean }>(endpoint + '/import', { method: 'POST', signal: ctrl.signal, body: JSON.stringify({ video_index: index, expected_url: video.url }) });
        if (!result?.asset_id || (!result.job_id && !result.duplicate)) throw new Error('无法读取导入结果，请检查知识库。');
        assetId = result.asset_id; duplicate = Boolean(result.duplicate);
      } else {
        const asset = await createAsset({ title: video.title || video.url, source_type: 'url', source_uri: video.url });
        assetId = asset.id; duplicate = Boolean(asset.duplicate);
      }
      if (ctrl.signal.aborted) return;
      update(turn.id, (current) => ({ ...current, cardImports: { ...(current.cardImports ?? {}), [index]: assetId } }));
      if (duplicate) {
        toast('这条视频已经在知识库里了，不会重复转录', 'info', { action: { label: '打开', onClick: () => navigate('/assets/' + encodeURIComponent(assetId)) } });
      } else {
        flyToTray(card, { label: video.title, image: cover });
      }
      notifyAssetsChanged(); refreshTray();
    } catch (error) {
      if (ctrl.signal.aborted) return;
      if (error instanceof HttpError && [404, 409].includes(error.status)) setLatestId(null);
      toast(error instanceof Error ? error.message : '导入失败', 'error');
    } finally {
      if (pendingImport.current === ctrl) pendingImport.current = null;
      if (!ctrl.signal.aborted) setImporting(null);
    }
  };

  const clearConversation = async () => {
    if (loading || pendingClear.current) return;
    if (!confirmClear) { setConfirmClear(true); return; }
    setConfirmClear(false);
    const ctrl = new AbortController();
    pendingClear.current = ctrl;
    setClearing(true);
    stream.current?.abort(); stream.current = null;
    pendingImport.current?.abort(); pendingImport.current = null;
    setTurns((previous) => previous.map((turn) => turn.streaming ? { ...turn, streaming: false } : turn));
    setSending(false); setImporting(null);
    try {
      await fetchJSON(endpoint + '/clear', { method: 'POST', body: '{}', signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setTurns([]); setLatestId(null); setThinkingOpen({}); setDraft(''); setRestoreError(''); setCurrentTitle('新对话');
      toast('对话已清空', 'success');
      refreshSessionList();
    } catch (error) {
      if (!ctrl.signal.aborted) toast('无法确认清空：' + (error instanceof Error ? error.message : '请稍后重试'), 'error');
    } finally {
      if (pendingClear.current === ctrl) pendingClear.current = null;
      if (!ctrl.signal.aborted) setClearing(false);
    }
  };

  const newChat = () => navigate(getSearchSessionUrl(createSearchSessionId()));
  const openSession = (id: string) => { if (id !== sessionId) navigate(getSearchSessionUrl(id)); };
  const removeSessions = async (ids: string[] | null) => {
    try {
      const touchesCurrent = ids === null || ids.includes(sessionId);
      if (touchesCurrent) { stream.current?.abort(); stream.current = null; pendingImport.current?.abort(); pendingImport.current = null; }
      const { deleted } = await deleteSearchSessions(ids);
      toast(ids === null ? '已清空全部 ' + deleted + ' 个会话' : '已删除 ' + deleted + ' 个会话', 'success');
      setRecentSessions((previous) => (ids === null ? [] : previous.filter((item) => !ids.includes(item.session_id))));
      if (touchesCurrent) newChat(); else refreshSessionList();
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除失败', 'error');
      refreshSessionList();
    }
  };
  const historyItems = useMemo(() => recentSessions.map((item) => ({ id: item.session_id, title: item.title, updated_at: item.updated_at })), [recentSessions]);
  const blocked = sending || loading || clearing || Boolean(restoreError) || importing !== null;
  const canSend = !blocked && Boolean(draft.trim()) && draft.trim().length <= 8000;
  const lastAssistant = [...turns].reverse().find((turn) => turn.role === 'assistant');

  return (
    <div className="app-viewport-h flex min-h-0 overflow-hidden">
      <HistoryRail
        items={historyItems} current={sessionId} label="最近会话" newLabel="新对话" emptyText="还没有历史会话" pillId="session-pill"
        footer="会话标题由对话内容自动生成，记录保存在本机。" onNew={newChat} onOpen={openSession} onDelete={removeSessions}
        extra={legacySessionId && !recentSessions.some((item) => item.session_id === legacySessionId) ? (
          <button type="button" onClick={() => openSession(legacySessionId)} className="mb-2 flex w-full items-center gap-2 rounded-[12px] px-3 py-2 text-left text-[12px] text-ink-3 transition hover:bg-ink/[0.04] hover:text-ink">
            <History size={13} />恢复旧会话
          </button>
        ) : undefined}
      />
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-line/70 bg-paper/70 px-4 backdrop-blur-xl sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="hue-tile hue-chat h-8 w-8 shrink-0 rounded-[10px]"><Search size={15} strokeWidth={2.3} /></span>
            <div className="min-w-0">
              <h1 className="truncate text-[14px] font-semibold text-ink">{currentTitle}</h1>
              <p className="truncate text-[11px] text-ink-3">发现视频 · 同时搜索 B 站与 YouTube</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <select aria-label="打开最近会话" value="" onChange={(event) => openSession(event.target.value)} className="h-8 max-w-[132px] cursor-pointer rounded-[10px] bg-transparent px-2 text-[12px] text-ink-2 outline-none ring-1 ring-line transition hover:ring-ink-4 xl:hidden">
              <option value="" disabled>最近会话</option>
              {recentSessions.filter((item) => item.session_id !== sessionId).map((item) => <option key={item.session_id} value={item.session_id}>{item.title || '新对话'}</option>)}
              {legacySessionId && legacySessionId !== sessionId && <option value={legacySessionId}>恢复旧会话</option>}
            </select>
            <button type="button" onClick={newChat} className="btn btn-ghost btn-sm xl:hidden"><MessageSquarePlus size={14} />新对话</button>
            <TrayButton />
            <button
              type="button" disabled={loading || clearing || turns.length === 0} onClick={() => void clearConversation()}
              className={clsx('btn btn-sm', confirmClear ? 'btn-danger' : 'btn-ghost')}
            >
              <Trash2 size={13} />{clearing ? '清空中…' : confirmClear ? '确认清空？' : '清空对话'}
            </button>
          </div>
        </header>

        <div
          ref={transcript} role="region" aria-label="对话记录" tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none"
          onScroll={(event) => { const element = event.currentTarget; follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64; }}
        >
          <div ref={transcriptContent} className="mx-auto flex min-h-full w-full max-w-[1040px] flex-col gap-7 px-4 py-6 sm:px-8 lg:py-8">
            {restoreError && <p role="alert" className="rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_8%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">无法恢复对话：{restoreError}</p>}
            {loading ? (
              <div role="status" aria-label="正在恢复对话" className="space-y-5">
                <div className="skeleton ml-auto h-10 w-1/3" /><div className="skeleton h-28 w-3/4" /><div className="grid grid-cols-2 gap-3"><div className="skeleton h-40" /><div className="skeleton h-40" /></div>
              </div>
            ) : turns.length === 0 ? (
              <EmptyHero disabled={blocked} onPick={(text) => send(text)} />
            ) : turns.map((turn) => {
              const isLatestResults = latestId === turn.id;
              return (
                <motion.article
                  key={turn.id} aria-label={turn.role === 'assistant' ? '助手回复' : '我的消息'}
                  initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft}
                  className={clsx('min-w-0 [overflow-wrap:anywhere]', turn.role === 'user' && 'mx-auto w-full max-w-[860px]')}
                >
                  <ChatMessage
                    role={turn.role} content={turn.content} isStreaming={turn.streaming} timestamp={turn.streaming ? undefined : turn.timestamp}
                    streamingLabel={turn.videos ? '已找到 ' + turn.videos.length + ' 个视频，正在挑选推荐…' : '正在搜索视频…'}
                    beforeContent={turn.role === 'assistant' ? (
                      <ThinkingBlock
                        turn={turn}
                        open={thinkingOpen[turn.id] ?? (Boolean(turn.streaming) && !turn.content)}
                        onToggle={() => setThinkingOpen((previous) => ({ ...previous, [turn.id]: !(previous[turn.id] ?? (Boolean(turn.streaming) && !turn.content)) }))}
                      />
                    ) : undefined}
                  >
                    {turn.videos && turn.videos.length > 0 && (
                      <SearchTurnResults
                        turnId={turn.id} videos={turn.videos} start={turn.videoStart ?? 0} historic={!isLatestResults}
                        pending={importing?.turn === turn.id ? importing.index : null}
                        locked={sending || importing !== null || clearing}
                        imported={turn.cardImports ?? {}} library={library} keyOf={videoKey}
                        onImport={(index, card, cover) => void importVideo(turn, index, card, cover)}
                      />
                    )}
                    {turn.imports && turn.imports.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {turn.imports.map((item) => (
                          <span key={item.asset_id + ':' + item.job_id} className="inline-flex max-w-full items-center gap-2 rounded-full bg-card py-1 pl-1 pr-3 text-[12px] text-ink-2 shadow-card ring-1 ring-line">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--color-success)_12%,var(--color-card))] text-success"><CircleCheck size={13} /></span>
                            <span className="truncate">已加入知识库：{item.title || '搜索结果'}</span>
                            <button type="button" onClick={() => openTray()} className="shrink-0 font-semibold text-brand">看进度</button>
                            <Link to={'/assets/' + encodeURIComponent(item.asset_id)} className="shrink-0 font-semibold text-ink-2 hover:text-ink">打开</Link>
                          </span>
                        ))}
                      </div>
                    )}
                    {turn.error && <p role="alert" className="mt-3 flex items-start gap-2 text-[12.5px] text-danger"><AlertCircle size={15} className="mt-0.5 shrink-0" />{turn.error}</p>}
                  </ChatMessage>
                </motion.article>
              );
            })}
          </div>
        </div>

        <footer className="shrink-0 px-4 pb-4 pt-2 sm:px-8">
          <form onSubmit={(event) => { event.preventDefault(); send(); }} className="mx-auto w-full max-w-[860px]">
            <div className={clsx('prism-ring flex items-end gap-2 rounded-[22px] bg-card p-2 pl-3 shadow-float', blocked && !sending && 'opacity-80')} data-active={sending || undefined}>
              <AssistantMark active={sending} className="mb-1 hidden sm:flex" />
              <textarea
                ref={composer} aria-label="搜索内容" maxLength={8000} rows={1} value={draft}
                placeholder={lastAssistant?.videos?.length ? '继续追问，例如：把第 2 个导入知识库 / 再找几个更短的' : '描述你想看的视频，例如：找几个适合入门 RAG 的中文教程'}
                onChange={(event) => { setDraft(event.target.value); resizeComposer(); }}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); if (!event.repeat) send(); } }}
                className="max-h-[180px] min-h-[44px] min-w-0 flex-1 resize-none bg-transparent px-1 py-2.5 text-[14.5px] leading-6 text-ink outline-none placeholder:text-ink-4"
              />
              {sending ? (
                <button type="button" onClick={stop} aria-label="停止生成" className="btn btn-secondary btn-md btn-icon mb-0.5 shrink-0 rounded-[14px]"><Square size={13} fill="currentColor" /></button>
              ) : (
                <button type="submit" aria-label="发送消息" disabled={!canSend} className="btn btn-primary btn-md btn-icon mb-0.5 shrink-0 rounded-[14px]"><ArrowUp size={17} strokeWidth={2.4} /></button>
              )}
            </div>
            <p className="mt-2 hidden items-center justify-center gap-1.5 text-[11px] text-ink-4 sm:flex">
              <span className="kbd">Enter</span>发送<span className="kbd">Shift</span>+<span className="kbd">Enter</span>换行 · 结果卡片可一键导入，转录在后台进行
            </p>
          </form>
        </footer>
      </section>
    </div>
  );
}

function NewSearchEntry({ ask }: { ask: string | null }) {
  const [sessionId] = useState(() => createSearchSessionId());
  return <Navigate replace to={getSearchSessionUrl(sessionId, ask ?? undefined)} />;
}

export default function SearchAgent() {
  const location = useLocation();
  const [params] = useSearchParams();
  const { sessionId, ask } = readSearchRoute(params);
  return sessionId ? <SearchAgentConversation key={sessionId} sessionId={sessionId} ask={ask} /> : <NewSearchEntry key={location.key} ask={ask} />;
}
