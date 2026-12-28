import clsx from 'clsx';
import { CircleAlert, CircleCheck, RefreshCw, RotateCw, Wifi, WifiOff } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { useTranscriptionProgress } from '../hooks/useTranscriptionProgress';
import { LiveBars } from '../ui/Spinner';
import { spring } from '../ui/motion';
import {
  formatElapsed,
  formatTimestamp,
  isTerminalJobStatus,
  parseServerTimestamp,
  stageLabel,
  statusLabel,
} from './TranscriptionProgress.model';
import styles from './TranscriptionProgress.module.css';

interface Props {
  jobId: string;
  onTerminal?: () => void;
  onCancel?: () => void;
  cancelling?: boolean;
  compact?: boolean;
  /** Shown between the live subtitles and the processing log. */
  extra?: ReactNode;
}

function connectionLabel(connection: 'checking' | 'live' | 'polling' | 'retrying'): string {
  switch (connection) {
    case 'live': return '实时更新已连接';
    case 'polling': return '实时连接不可用，正在同步任务状态';
    case 'retrying': return '正在恢复实时连接';
    default: return '正在读取任务状态';
  }
}

function statusHue(status: string | undefined): string {
  if (status === 'completed') return 'hue-success';
  if (status === 'partial_success') return 'hue-warning';
  if (status === 'failed' || status === 'error') return 'hue-danger';
  if (status === 'cancelled' || status === 'cancel_requested') return 'hue-ink';
  return 'hue-live';
}

export default function TranscriptionProgress({ jobId, onTerminal, onCancel, cancelling = false, compact = false, extra }: Props) {
  const state = useTranscriptionProgress(jobId, onTerminal);
  const job = state.job;
  const percent = job?.status === 'completed' ? 100 : job?.progress;
  const known = percent !== null && percent !== undefined;
  const logs = state.events.slice(-8).reverse();
  const isTerminal = isTerminalJobStatus(job?.status);
  const running = Boolean(job) && !isTerminal;
  const failed = job?.status === 'failed' || job?.status === 'error';
  const disconnected = !job && Boolean(state.error);
  const stageText = job ? stageLabel(job.stage) : disconnected ? '暂时连不上本地服务' : '正在建立任务连接';
  const chipText = job ? statusLabel(job.status) : disconnected ? '连接中断' : statusLabel(undefined);
  const connectionText = isTerminal ? '任务状态已结束' : connectionLabel(state.connection);
  const previews = state.previews.slice(compact ? -2 : undefined);
  const hue = statusHue(job?.status);
  const trackClass = clsx(styles.track, running && styles.live, job?.status === 'completed' && styles.completed, failed && styles.failed);

  return (
    <section className={clsx('relative', compact ? 'px-4 py-3.5 sm:px-5' : 'p-5', hue)} aria-live="polite" aria-busy={!isTerminal}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className={clsx('flex shrink-0 items-center justify-center rounded-[11px] hue-soft hue-text', compact ? 'h-8 w-8' : 'h-10 w-10')}>
            {running ? <LiveBars /> : failed ? <CircleAlert size={17} /> : job?.status === 'completed' ? <CircleCheck size={17} /> : <RotateCw size={15} />}
          </span>
          <div className="min-w-0">
            <h2 className={clsx('title-font font-semibold text-ink', compact ? 'text-[14px]' : 'text-[16px]')}>转录进度</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-ink-3">
              <span className="font-semibold text-ink-2">{stageText}</span>
              <span className="num">已用时 {formatElapsed(state.elapsedMs)}</span>
              {job && <span>第 {job.attempt} 次尝试</span>}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {running && onCancel && (
            <button type="button" onClick={onCancel} disabled={cancelling || job?.status === 'cancel_requested'} className="btn btn-ghost btn-sm">
              {cancelling || job?.status === 'cancel_requested' ? '正在取消…' : '取消转录'}
            </button>
          )}
          {known && <span className="num text-[18px] font-semibold text-ink">{Math.round(percent)}<span className="text-[12px] text-ink-3">%</span></span>}
          <span className="hue-chip">{running && <span className="hue-dot" />}{chipText}</span>
        </div>
      </div>

      <div className={clsx(compact ? 'mt-3' : 'mt-4')}>
        {known ? (
          <div className={trackClass} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
            <div className={styles.fill} style={{ width: String(percent) + '%' }} />
          </div>
        ) : (
          <div className={trackClass} aria-hidden="true">{running && <span className={styles.indeterminate} />}</div>
        )}
      </div>

      {job?.message && <p className="mt-2.5 text-[12.5px] leading-5 text-ink-2">{job.message}</p>}
      {job?.error && <p className="mt-2.5 rounded-[10px] bg-[color-mix(in_oklab,var(--color-danger)_8%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger [overflow-wrap:anywhere]" role="alert">{job.error}</p>}
      {state.error && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-[12.5px] text-danger [overflow-wrap:anywhere]" role="alert">{state.error}</p>
          {!isTerminal && (
            <button type="button" onClick={state.retry} className="btn btn-secondary btn-sm shrink-0">
              <RefreshCw size={13} aria-hidden="true" />重试连接
            </button>
          )}
        </div>
      )}
      {!compact && (
        <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-ink-4">
          {state.connection === 'live' || isTerminal ? <Wifi size={11} /> : <WifiOff size={11} />}{connectionText}
        </p>
      )}

      {previews.length > 0 && (
        <div className={clsx(compact ? 'mt-3' : 'mt-5 border-t border-line-2 pt-4')}>
          <h3 className="eyebrow">实时字幕片段</h3>
          <div className={clsx('mt-2 grid gap-1.5', compact && 'sm:grid-cols-2')}>
            <AnimatePresence initial={false}>
              {previews.map((preview) => (
                <motion.div
                  key={String(preview.start_ms) + '-' + String(preview.end_ms) + '-' + preview.text}
                  initial={{ opacity: 0, y: 8, filter: 'blur(3px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={spring.soft}
                  className="flex min-w-0 items-start gap-2.5 rounded-[11px] bg-paper/70 px-3 py-2 text-[12.5px] leading-5 text-ink-2"
                >
                  <time className="timecode shrink-0 pt-px text-[11px] font-semibold text-transcript">{formatTimestamp(preview.start_ms)}</time>
                  <span className={clsx('min-w-0', compact && 'truncate')}>{preview.text}</span>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      )}

      {extra}

      {!compact && logs.length > 0 && (
        <div className="mt-5 border-t border-line-2 pt-4">
          <h3 className="eyebrow">处理日志</h3>
          <ol className={clsx(styles.timeline, 'mt-3')}>
            {logs.map((event, index) => (
              <li key={event.id} className="relative text-[12px] leading-5 text-ink-3">
                <span className={styles.dot} style={{ ['--dot' as string]: index === 0 ? (event.error ? 'var(--color-danger)' : 'var(--color-brand)') : 'var(--color-ink-4)' }} />
                <time className="timecode mr-2 text-[11px] text-ink-4">{event.created_at ? new Date(parseServerTimestamp(event.created_at)).toLocaleTimeString('zh-CN') : '—'}</time>
                <strong className="font-semibold text-ink-2">{statusLabel(event.status)}</strong>
                {event.stage ? ' · ' + stageLabel(event.stage) : ''}
                {event.error ? ' · ' + event.error : ''}
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
