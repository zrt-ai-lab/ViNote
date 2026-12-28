import clsx from 'clsx';
import { ArrowUpRight, CheckCircle2, ChevronLeft, CircleAlert, Inbox, ListTodo, RotateCcw, WifiOff, X } from 'lucide-react';
import { AnimatePresence, motion, useAnimationControls } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cancelJob, createTranscriptionJob, listTasks, type Job } from '../api/v2';
import { parseServerTime } from '../ui/time';
import { toast } from './toastStore';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { AssetCover } from '../ui/Cover';
import type { FlyDetail } from '../ui/events';
import { spring } from '../ui/motion';
import { ProgressRing } from '../ui/Spinner';
import { SegmentedTabs } from '../ui/SegmentedTabs';
import { formatDay } from '../ui/time';
import { publishTrayState } from '../ui/trayState';
import TranscriptionProgress from './TranscriptionProgress';
import { LiveNotesPeek } from './LiveSummary';
import { formatTimestamp, isTerminalJobStatus, stageLabel, statusLabel } from './TranscriptionProgress.model';

type Filter = 'active' | 'attention' | 'done';
interface Ghost extends FlyDetail { id: number; to: { x: number; y: number } }

const SEEN_KEY = 'vinote-task-tray-seen';
const isAttention = (task: Job) => ['failed', 'cancelled', 'error'].includes(task.status);

function taskTitle(task: Job): string {
  return task.asset_title || (task.kind === 'transcribe' ? '视频资源' : task.kind);
}

function taskAsset(task: Job) {
  return { id: task.asset_id, title: taskTitle(task), source_type: task.source_type ?? 'url', source_uri: task.source_uri ?? null };
}

function readSeen(): Set<string> {
  try { return new Set(JSON.parse(window.localStorage.getItem(SEEN_KEY) || '[]') as string[]); } catch { return new Set(); }
}

function TaskRow({ task, onOpen, index, onRetry }: { task: Job; onOpen: () => void; index: number; onRetry?: () => void }) {
  const terminal = isTerminalJobStatus(task.status);
  const attention = isAttention(task);
  const progress = typeof task.progress === 'number' ? Math.round(task.progress) : null;
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ ...spring.soft, delay: index * 0.03 }}
      className="group flex w-full items-center gap-1 rounded-[16px] bg-card/80 p-2.5 ring-1 ring-line-2 transition hover:bg-card hover:shadow-card"
    >
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <div className="relative h-12 w-[76px] shrink-0 overflow-hidden rounded-[10px] ring-1 ring-black/5">
          <AssetCover asset={taskAsset(task)} compact className="h-full w-full" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/25">
            {attention ? <CircleAlert size={16} className="text-white" /> : terminal ? <CheckCircle2 size={16} className="text-white" /> : <ProgressRing value={progress} size={24} stroke={3} track="rgb(255 255 255 / 0.3)" />}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-ink">{taskTitle(task)}</p>
          <p className={clsx('mt-0.5 flex items-center gap-1.5 text-[11.5px]', attention ? 'text-danger' : terminal ? 'text-ink-3' : 'text-brand')}>
            {terminal ? statusLabel(task.status) : stageLabel(task.stage)}
            {!terminal && progress !== null && <span className="num font-semibold">{progress}%</span>}
            {terminal && <span className="text-ink-4">· {formatDay(task.updated_at || task.created_at)}</span>}
          </p>
          {!terminal && (
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-paper-2">
              <motion.div className="h-full rounded-full" style={{ background: 'var(--spectrum)' }} animate={{ width: (progress ?? 12) + '%' }} transition={spring.gentle} />
            </div>
          )}
          {task.preview?.text && !terminal && <p className="mt-1 truncate text-[11px] text-ink-3"><span className="timecode mr-1.5 text-transcript">{formatTimestamp(task.preview.start_ms)}</span>{task.preview.text}</p>}
          {attention && task.error && <p className="mt-0.5 truncate text-[11px] text-ink-3">{task.error}</p>}
        </div>
      </button>
      {attention && onRetry && (
        <button type="button" onClick={onRetry} aria-label="重新转录" title="重新转录" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-3 transition hover:bg-paper-2 hover:text-ink">
          <RotateCcw size={14} />
        </button>
      )}
    </motion.div>
  );
}

export default function TaskTray() {
  const { pathname } = useLocation();
  const docked = pathname.startsWith('/search') || pathname.startsWith('/knowledge');
  const [tasks, setTasks] = useState<Job[]>([]);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>('active');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [seen, setSeen] = useState<Set<string>>(readSeen);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const capsule = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const bounce = useAnimationControls();
  const pollNow = useRef<() => void>(() => undefined);

  const active = useMemo(() => tasks.filter((task) => !isTerminalJobStatus(task.status)), [tasks]);
  const attention = useMemo(() => {
    // A failure is resolved once the same asset has a later successful or running transcription.
    const healthy = new Set(tasks.filter((task) => !isAttention(task)).map((task) => task.asset_id));
    return tasks.filter((task) => isAttention(task) && !healthy.has(task.asset_id));
  }, [tasks]);
  const done = useMemo(() => tasks.filter((task) => isTerminalJobStatus(task.status) && !isAttention(task)).slice(0, 12), [tasks]);
  const unseen = attention.filter((task) => !seen.has(task.id)).length;
  const badge = active.length + unseen;
  const average = active.length ? (active.some((task) => typeof task.progress === 'number') ? active.reduce((sum, task) => sum + (task.progress ?? 0), 0) / active.length : null) : 100;
  const selected = selectedId ? tasks.find((task) => task.id === selectedId) ?? null : null;

  useEffect(() => {
    publishTrayState({ active: active.length, attention: unseen, progress: active.length ? average : null });
  }, [active.length, unseen, average]);
  const list = filter === 'active' ? active : filter === 'attention' ? attention : done;

  useEffect(() => {
    let disposed = false;
    let timer = 0;
    let running = false;
    const tick = () => {
      window.clearTimeout(timer);
      let failed = false;
      void listTasks().then((next) => {
        if (disposed) return;
        setOffline(false);
        setTasks(next);
        running = next.some((task) => !isTerminalJobStatus(task.status));
      }).catch(() => {
        failed = true;
        if (!disposed) setOffline(true);
      }).finally(() => {
        if (!disposed) timer = window.setTimeout(tick, failed || running ? 2500 : 15000);
      });
    };
    pollNow.current = tick;
    tick();
    const refresh = () => tick();
    window.addEventListener('vinote:refresh-tray', refresh);
    window.addEventListener('focus', refresh);
    return () => { disposed = true; window.clearTimeout(timer); window.removeEventListener('vinote:refresh-tray', refresh); window.removeEventListener('focus', refresh); };
  }, []);

  const markSeen = useCallback(() => {
    setSeen((previous) => {
      const next = new Set(previous);
      attention.forEach((task) => next.add(task.id));
      try { window.localStorage.setItem(SEEN_KEY, JSON.stringify([...next].slice(-200))); } catch { /* optional */ }
      return next;
    });
  }, [attention]);

  const openTray = useCallback((next: boolean, preferred?: Filter) => {
    setOpen(next);
    setSelectedId(null);
    if (next) {
      markSeen();
      const recent = done.some((task) => Date.now() - (parseServerTime(task.updated_at || task.created_at)?.getTime() ?? 0) < 15 * 60 * 1000);
      setFilter(preferred ?? (active.length ? 'active' : recent ? 'done' : unseen ? 'attention' : done.length ? 'done' : 'attention'));
      pollNow.current();
    }
  }, [active.length, done, unseen, markSeen]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<Filter | undefined>).detail;
      openTray(true, detail === 'active' || detail === 'attention' || detail === 'done' ? detail : undefined);
    };
    const onToggle = () => openTray(!open);
    const onFly = (event: Event) => {
      const detail = (event as CustomEvent<FlyDetail>).detail;
      const anchor = document.querySelector('[data-tray-anchor]') ?? capsule.current;
      const box = anchor?.getBoundingClientRect();
      const to = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: window.innerWidth - 80, y: window.innerHeight - 40 };
      setGhosts((previous) => [...previous, { ...detail, id: Date.now() + Math.random(), to }]);
      window.setTimeout(() => pollNow.current(), 400);
    };
    window.addEventListener('vinote:open-tray', onOpen);
    window.addEventListener('vinote:toggle-tray', onToggle);
    window.addEventListener('vinote:fly-to-tray', onFly);
    return () => {
      window.removeEventListener('vinote:open-tray', onOpen);
      window.removeEventListener('vinote:toggle-tray', onToggle);
      window.removeEventListener('vinote:fly-to-tray', onFly);
    };
  }, [open, openTray]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || capsule.current?.contains(target) || (target instanceof Element && target.closest('[data-tray-anchor]'))) return;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', onDown); };
  }, [open]);

  const landed = (id: number) => {
    setGhosts((previous) => previous.filter((ghost) => ghost.id !== id));
    void bounce.start({ scale: [1, 1.18, 0.94, 1.05, 1], rotate: [0, -4, 3, 0], transition: { duration: 0.6 } });
  };

  const retry = async (task: Job) => {
    try {
      await createTranscriptionJob(task.asset_id);
      toast('已重新加入转录队列', 'success');
      setFilter('active');
      pollNow.current();
    } catch (err) {
      toast(err instanceof Error ? err.message : '重新转录失败', 'error');
    }
  };

  const cancel = async (task: Job) => {
    if (cancelling) return;
    setCancelling(true);
    try {
      await cancelJob(task.id);
      toast('正在取消转录', 'info');
      pollNow.current();
    } catch (err) {
      toast(err instanceof Error ? err.message : '取消转录失败', 'error');
    } finally {
      setCancelling(false);
    }
  };

  if (!tasks.length && !ghosts.length && !open) return null;

  return (
    <>
      {!docked && <motion.button
        ref={capsule} type="button" animate={bounce} onClick={() => openTray(!open)} aria-expanded={open} aria-label="打开后台任务"
        className="glass-strong fixed bottom-[84px] right-3 z-40 flex h-12 items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 lg:bottom-6 lg:right-6"
        whileHover={{ y: -2 }} whileTap={{ scale: 0.95 }}
      >
        <ProgressRing value={active.length ? average : 100} size={36} stroke={3.5}>
          {active.length ? <span className="num text-[11px] font-bold text-ink"><AnimatedNumber value={active.length} /></span> : <ListTodo size={15} className="text-ink-2" />}
        </ProgressRing>
        <span className="text-left">
          <span className="block text-[12.5px] font-semibold leading-4 text-ink">后台任务</span>
          <span className="block text-[10.5px] leading-4 text-ink-3">{offline ? '连不上本地服务' : active.length ? active.length + ' 个进行中' : unseen ? unseen + ' 个需处理' : '全部完成'}</span>
        </span>
        {!offline && badge > 0 && <span className={clsx('absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-brand', unseen ? 'bg-danger' : 'bg-brand')}>{badge}</span>}
      </motion.button>}

      <AnimatePresence>
        {open && (
          <motion.aside
            ref={panel} aria-label="后台任务面板"
            initial={{ opacity: 0, y: 16, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.96, transition: { duration: 0.16 } }}
            transition={spring.bouncy} style={{ transformOrigin: docked ? 'top right' : 'bottom right' }}
            className={clsx('glass-strong fixed right-3 z-40 flex w-[min(94vw,420px)] flex-col overflow-hidden rounded-[24px] lg:right-6', docked ? 'top-[124px] max-h-[min(640px,calc(100dvh-220px))] lg:top-[68px] lg:max-h-[min(640px,calc(100dvh-90px))]' : 'bottom-[144px] max-h-[min(640px,calc(100dvh-170px))] lg:bottom-[84px] lg:max-h-[min(640px,calc(100dvh-110px))]')}
          >
            <div className="spectrum-bar absolute inset-x-0 top-0" />
            <header className="flex shrink-0 items-center justify-between gap-3 px-4 pb-3 pt-4">
              <div className="flex min-w-0 items-center gap-2">
                {selected && <button type="button" onClick={() => setSelectedId(null)} aria-label="返回任务列表" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-3 transition hover:bg-ink/[0.06] hover:text-ink"><ChevronLeft size={16} /></button>}
                <div className="min-w-0">
                  <h2 className="title-font truncate text-[15px] font-semibold text-ink">{selected ? taskTitle(selected) : '后台任务'}</h2>
                  <p className="text-[11.5px] text-ink-3">{selected ? (selected.kind === 'transcribe' ? '视频导入与转录' : selected.kind) : '导入、转录和沉淀都在后台继续，可以随时离开页面'}</p>
                </div>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="关闭后台任务" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-3 transition hover:bg-ink/[0.06] hover:text-ink"><X size={15} /></button>
            </header>
            {offline && (
              <div className="mx-3 mb-2 flex flex-wrap items-center gap-2 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_9%,var(--color-card))] px-3 py-2 text-[12px] text-danger" role="alert">
                <WifiOff size={13} className="shrink-0" />
                <span className="min-w-0 flex-1">无法连接本地服务，请确认 ViNote 仍在运行。</span>
                <button type="button" onClick={() => pollNow.current()} className="font-semibold underline-offset-2 hover:underline">重试连接</button>
              </div>
            )}
            <AnimatePresence mode="wait" initial={false}>
              {selected ? (
                <motion.div key="detail" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 30 }} transition={spring.snappy} className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                  <div className="overflow-hidden rounded-[18px] bg-card ring-1 ring-line-2">
                    <TranscriptionProgress jobId={selected.id} cancelling={cancelling} onCancel={() => void cancel(selected)} extra={selected.asset_id ? <LiveNotesPeek assetId={selected.asset_id} transcribing={!isTerminalJobStatus(selected.status)} /> : null} />
                  </div>
                  {selected.asset_id && isAttention(selected) && (
                    <button type="button" onClick={() => void retry(selected)} className="btn btn-secondary btn-md mt-3 w-full">
                      <RotateCcw size={14} aria-hidden="true" />重新转录
                    </button>
                  )}
                  {selected.asset_id && (
                    <Link to={'/assets/' + encodeURIComponent(selected.asset_id)} onClick={() => setOpen(false)} className="btn btn-primary btn-md mt-3 w-full">查看资产<ArrowUpRight size={15} /></Link>
                  )}
                </motion.div>
              ) : (
                <motion.div key="list" initial={{ opacity: 0, x: -30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -30 }} transition={spring.snappy} className="flex min-h-0 flex-1 flex-col">
                  <div className="px-3">
                    <SegmentedTabs<Filter>
                      layoutId="tray-filter" value={filter} onChange={setFilter} className="w-full" ariaLabel="任务筛选"
                      items={[{ key: 'active', label: '进行中', count: active.length }, { key: 'attention', label: '需处理', count: attention.length, hue: 'hue-danger' }, { key: 'done', label: '已完成', count: done.length, hue: 'hue-success' }]}
                    />
                  </div>
                  <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                    <AnimatePresence initial={false}>
                      {list.map((task, index) => <TaskRow key={task.id} task={task} index={index} onOpen={() => setSelectedId(task.id)} onRetry={() => void retry(task)} />)}
                    </AnimatePresence>
                    {list.length === 0 && (
                      <div className="flex flex-col items-center px-4 py-10 text-center">
                        <span className="flex h-12 w-12 items-center justify-center rounded-[16px] bg-paper-2 text-ink-3"><Inbox size={20} /></span>
                        <p className="mt-3 text-[13px] font-semibold text-ink-2">{filter === 'active' ? '没有进行中的任务' : filter === 'attention' ? '没有需要处理的任务' : '还没有完成的任务'}</p>
                        <p className="mt-1 text-[11.5px] text-ink-3">在发现视频或工作台导入视频后，进度会出现在这里。</p>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.aside>
        )}
      </AnimatePresence>

      {ghosts.map((ghost) => {
        const startX = ghost.rect.x + ghost.rect.width / 2;
        const startY = ghost.rect.y + ghost.rect.height / 2;
        const midX = (startX + ghost.to.x) / 2 + 40;
        const midY = Math.min(startY, ghost.to.y) - 140;
        return (
          <motion.div
            key={ghost.id} aria-hidden="true"
            className="pointer-events-none fixed left-0 top-0 z-[90] flex items-center gap-2 rounded-full bg-card py-1 pl-1 pr-3 shadow-float ring-1 ring-line"
            initial={{ x: startX - 70, y: startY - 20, scale: 1, opacity: 1 }}
            animate={{ x: [startX - 70, midX - 70, ghost.to.x - 70], y: [startY - 20, midY, ghost.to.y - 20], scale: [1, 0.9, 0.35], opacity: [1, 1, 0.2] }}
            transition={{ duration: 0.85, ease: [0.45, 0, 0.25, 1], times: [0, 0.45, 1] }}
            onAnimationComplete={() => landed(ghost.id)}
          >
            {ghost.image ? <img src={ghost.image} alt="" className="h-8 w-12 rounded-full object-cover" /> : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-white"><ListTodo size={14} /></span>}
            <span className="max-w-[160px] truncate text-[12px] font-semibold text-ink">{ghost.label || '已加入后台任务'}</span>
          </motion.div>
        );
      })}
    </>
  );
}
