import clsx from 'clsx';
import { CircleAlert, NotebookPen, Play, RotateCw, Settings2, Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AssetSummary, SummaryNote } from '../api/v2';
import { useLiveSummary } from '../hooks/useLiveSummary';
import { Button } from '../ui/Button';
import { LiveBars } from '../ui/Spinner';
import { spring } from '../ui/motion';
import { formatClock } from '../ui/time';
import { originalAt, seekTo } from './AssetPlayer.model';

const STAMP = /\[(\d{1,2}(?::\d{1,2}){1,2})\]/g;
const NOTE = /^\s*[-*•]\s*\[(\d{1,2}(?::\d{1,2}){1,2})\]?\s*(.*)$/;

function toMs(value: string): number {
  return value.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000;
}

function stripBold(value: string): { title: string; text: string } {
  const match = /^\*\*(.+?)(?:\*\*\s*[:：]?\s*(.*))?$/.exec(value.trim());
  if (!match) return { title: '', text: value.replace(/\*\*/g, '').trim() };
  return { title: match[1].replace(/\*\*/g, ''), text: (match[2] ?? '').replace(/\*\*/g, '') };
}

interface Seek { canSeek: boolean; source: string | null }

function TimeChip({ ms, seek, className }: { ms: number; seek: Seek; className?: string }) {
  const label = formatClock(ms);
  const style = clsx('timecode inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10.5px] font-semibold transition hue-chat', 'bg-[color-mix(in_oklab,var(--color-chat)_10%,var(--color-card))] text-chat hover:bg-[color-mix(in_oklab,var(--color-chat)_18%,var(--color-card))]', className);
  if (seek.canSeek) {
    return <button type="button" className={style} onClick={() => { seekTo(ms); window.dispatchEvent(new CustomEvent('vinote:time', { detail: ms })); }} aria-label={'跳到 ' + label}><Play size={8} fill="currentColor" />{label}</button>;
  }
  const href = originalAt(seek.source, ms);
  return href ? <a href={href} target="_blank" rel="noreferrer" className={style} title="在原视频打开"><Play size={8} fill="currentColor" />{label}</a> : <span className={style}>{label}</span>;
}

function Caret() {
  return <span className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[2px] rounded-full bg-chat" style={{ animation: 'blink 1s steps(2, start) infinite' }} aria-hidden="true" />;
}

/** Renders the fixed summary shape (one line, key points, who it is for), also while it streams. */
function SummaryBody({ text, streaming, seek }: { text: string; streaming: boolean; seek: Seek }) {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const numbers = lines.reduce<number[]>((list, line) => [...list, (list.at(-1) ?? 0) + (/^[-*•]\s/.test(line) ? 1 : 0)], []);
  return (
    <div className="space-y-3">
      {lines.map((line, index) => {
        const last = index === lines.length - 1;
        if (line.startsWith('>')) {
          const body = line.replace(/^>\s*/, '').replace(/^一句话[:：]\s*/, '');
          return (
            <p key={index} className="relative rounded-[16px] bg-[linear-gradient(120deg,color-mix(in_oklab,var(--color-chat)_10%,var(--color-card)),color-mix(in_oklab,var(--color-transcript)_8%,var(--color-card)))] px-4 py-3.5 text-[16px] font-semibold leading-7 text-ink">
              <span className="mb-1 block text-[10.5px] font-semibold tracking-[0.16em] text-chat">一句话</span>
              {body}{streaming && last && <Caret />}
            </p>
          );
        }
        if (line.startsWith('#')) {
          return <h3 key={index} className="eyebrow pt-1">{line.replace(/^#+\s*/, '')}</h3>;
        }
        if (/^[-*•]\s/.test(line)) {
          const stamps = [...line.matchAll(STAMP)].map((match) => toMs(match[1]));
          const { title, text: rest } = stripBold(line.replace(/^[-*•]\s*/, '').replace(STAMP, '').trim());
          return (
            <motion.div key={index} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} className="flex gap-3 rounded-[14px] px-1 py-0.5">
              <span className="num mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-ink text-[11px] font-bold text-paper">{numbers[index]}</span>
              <p className="min-w-0 text-[13.5px] leading-6 text-ink-2">
                {title && <strong className="font-semibold text-ink">{title}</strong>}{title && rest ? '：' : ''}{rest}
                {stamps.map((ms) => <TimeChip key={ms} ms={ms} seek={seek} className="ml-1.5 align-[1px]" />)}
                {streaming && last && <Caret />}
              </p>
            </motion.div>
          );
        }
        return <p key={index} className="text-[13.5px] leading-6 text-ink-2">{line.replace(/\*\*/g, '')}{streaming && last && <Caret />}</p>;
      })}
      {streaming && !lines.length && <p className="text-[13px] text-ink-3">正在动笔<Caret /></p>}
    </div>
  );
}

function NoteRow({ note, seek, typing = false, fresh = false }: { note: SummaryNote; seek: Seek; typing?: boolean; fresh?: boolean }) {
  return (
    <motion.li
      layout initial={fresh ? { opacity: 0, x: -8, filter: 'blur(3px)' } : false} animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }} transition={spring.soft}
      className="relative pb-3.5 pl-6 last:pb-1"
    >
      <span className={clsx('absolute left-[3px] top-[7px] h-[9px] w-[9px] rounded-full ring-[3px] ring-card', typing ? 'bg-chat' : 'bg-[color-mix(in_oklab,var(--color-chat)_55%,var(--color-card))]')}>
        {typing && <span className="absolute inset-0 rounded-full bg-chat" style={{ animation: 'ping-soft 1.4s ease-out infinite' }} />}
      </span>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <TimeChip ms={note.start_ms} seek={seek} />
        {note.title && <span className="text-[13px] font-semibold text-ink">{note.title}</span>}
      </div>
      {(note.text || typing) && <p className="mt-0.5 text-[12.5px] leading-[1.65] text-ink-2">{note.text}{typing && <Caret />}</p>}
    </motion.li>
  );
}

/** Notes being typed right now: finished lines become rows, the open line carries the caret. */
function draftNotes(draft: string, fallback: number): SummaryNote[] {
  return draft.split('\n').map((line) => NOTE.exec(line)).filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => ({ start_ms: /^\d/.test(match[1]) ? toMs(match[1]) : fallback, ...stripBold(match[2]) }));
}

function NotesTimeline({ data, seek, live, className }: { data: AssetSummary; seek: Seek; live: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const typing = data.phase === 'noting' ? draftNotes(data.draft, data.covered_ms) : [];
  // Notes already there when the panel opened appear at once; later ones slide in.
  const [freshFrom] = useState(data.notes.length);
  useEffect(() => {
    const node = box.current;
    if (node && live && pinned.current) node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
  }, [live, data.notes.length, data.draft.length]);
  return (
    <div ref={box} onScroll={(event) => { const node = event.currentTarget; pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40; }}
      className={clsx('overflow-y-auto overscroll-contain pr-1', className)}>
      <ol className="relative before:absolute before:bottom-2 before:left-[7px] before:top-2 before:w-px before:bg-line">
        {data.notes.map((note, index) => <NoteRow key={note.start_ms + '-' + index} note={note} seek={seek} fresh={index >= freshFrom} />)}
        {typing.map((note, index) => <NoteRow key={'draft-' + index} note={note} seek={seek} typing={index === typing.length - 1} fresh />)}
      </ol>
    </div>
  );
}

function statusText(data: AssetSummary, transcribing: boolean): string {
  if (data.phase === 'listening') return transcribing ? (data.covered_ms > 0 ? '边听边记 · 已记到 ' + formatClock(data.covered_ms) : '边听边记 · 攒够一小段就落笔') : '正在整理';
  if (data.phase === 'noting') return (data.live ? '边听边记' : '逐段记笔记') + ' · 已记到 ' + formatClock(data.covered_ms);
  if (data.phase === 'summarizing') return '笔记记完，正在汇总全片';
  if (data.status === 'done') return data.notes.length + ' 条时间线笔记';
  return '';
}

export default function LiveSummary({ assetId, transcribing, transcriptSize, canSeek, source }: { assetId: string; transcribing: boolean; transcriptSize: number; canSeek: boolean; source: string | null }) {
  const { data, error, regenerate } = useLiveSummary(assetId, transcribing, transcriptSize);
  const [busy, setBusy] = useState(false);
  const seek = useMemo(() => ({ canSeek, source }), [canSeek, source]);
  if (!data) return null;
  if (data.status === 'idle' && !transcribing) return null;
  const running = data.status === 'running';
  const summaryText = data.phase === 'summarizing' ? data.draft : data.summary;
  const showSummary = Boolean(summaryText) || data.phase === 'summarizing';
  const redo = async () => { setBusy(true); try { await regenerate(); } finally { setBusy(false); } };

  return (
    <section aria-label="AI 总结" className="relative mb-5 overflow-hidden rounded-[22px] bg-card shadow-card ring-1 ring-line hue-chat">
      {running && <span className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[linear-gradient(90deg,transparent,var(--color-chat),var(--color-transcript),transparent)] bg-[length:200%_100%]" style={{ animation: 'shimmer 1.8s linear infinite' }} />}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="hue-tile h-9 w-9 rounded-[11px]">{running ? <LiveBars /> : <Sparkles size={16} />}</span>
          <div className="min-w-0">
            <h2 className="title-font text-[16px] font-semibold text-ink">AI 总结</h2>
            <p className="mt-0.5 text-[11.5px] text-ink-3">
              {data.status === 'unavailable' ? '配置大模型后，转录时会边听边记，完成后自动汇总' : data.status === 'error' ? data.error : statusText(data, transcribing) || '转录开始后，这里会实时出现笔记'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {running && <span className="hue-chip"><span className="hue-dot" />{data.live ? '实时' : '生成中'}</span>}
          {data.status === 'unavailable' && <Link to="/settings" className="btn btn-secondary btn-sm"><Settings2 size={13} />去设置模型</Link>}
          {(data.status === 'done' || data.status === 'error') && <Button size="sm" variant="ghost" icon={RotateCw} loading={busy} onClick={() => void redo()}>重新总结</Button>}
        </div>
      </div>

      {error && <p role="alert" className="mx-5 mb-3 flex items-center gap-2 text-[12px] text-danger"><CircleAlert size={13} />{error}</p>}

      <AnimatePresence mode="wait" initial={false}>
        {showSummary ? (
          <motion.div key="summary" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring.soft}
            className="grid gap-5 border-t border-line-2 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <SummaryBody text={summaryText} streaming={data.phase === 'summarizing'} seek={seek} />
            {data.notes.length > 0 && (
              <div className="min-w-0 rounded-[16px] bg-paper/60 p-3.5 ring-1 ring-line-2">
                <h3 className="eyebrow mb-2.5 flex items-center gap-1.5"><NotebookPen size={11} />时间线笔记 · {data.notes.length}</h3>
                <NotesTimeline data={data} seek={seek} live={false} className="max-h-[360px]" />
              </div>
            )}
          </motion.div>
        ) : (data.notes.length > 0 || running) && (
          <motion.div key="notes" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="border-t border-line-2 px-5 py-4">
            {data.notes.length === 0 && data.phase !== 'noting' ? (
              <div className="flex items-center gap-3 rounded-[14px] bg-paper/60 px-4 py-3.5 text-[12.5px] text-ink-3 ring-1 ring-line-2">
                <LiveBars className="text-chat" />
                {transcribing ? '正在听…攒够一小段内容就会写下第一条笔记' : '正在读取原文，马上开始记笔记'}
              </div>
            ) : (
              <NotesTimeline data={data} seek={seek} live className="max-h-[440px]" />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}


/** Compact view for the task tray: the newest notes while transcribing, the one-line summary afterwards. */
export function LiveNotesPeek({ assetId, transcribing }: { assetId: string; transcribing: boolean }) {
  const { data } = useLiveSummary(assetId, transcribing, 0);
  if (!data || data.status === 'unavailable' || (data.status === 'idle' && !transcribing)) return null;
  const headline = /^>\s*(?:一句话[:：]\s*)?(.+)$/m.exec(data.summary || (data.phase === 'summarizing' ? data.draft : ''))?.[1];
  const typing = data.phase === 'noting' ? draftNotes(data.draft, data.covered_ms) : [];
  const recent = [...data.notes, ...typing].slice(-3);
  return (
    <section className="mt-4 rounded-[16px] bg-[color-mix(in_oklab,var(--color-chat)_6%,var(--color-card))] p-3.5 ring-1 ring-[color-mix(in_oklab,var(--color-chat)_18%,transparent)] hue-chat" aria-label="实时笔记">
      <h3 className="flex items-center justify-between gap-2 text-[12.5px] font-semibold text-ink">
        <span className="flex items-center gap-1.5">{data.status === 'running' ? <LiveBars className="text-chat" /> : <Sparkles size={13} className="text-chat" />}AI 实时笔记</span>
        <span className="text-[11px] font-normal text-ink-3">{statusText(data, transcribing)}</span>
      </h3>
      {headline ? (
        <p className="mt-2.5 text-[13px] font-semibold leading-6 text-ink">{headline}{data.phase === 'summarizing' && <Caret />}</p>
      ) : recent.length ? (
        <ol className="mt-2.5 space-y-2">
          {recent.map((note, index) => (
            <motion.li key={note.start_ms + '-' + note.title + '-' + index} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft} className="text-[12px] leading-5 text-ink-2">
              <span className="timecode mr-1.5 text-[10.5px] font-semibold text-chat">{formatClock(note.start_ms)}</span>
              {note.title && <strong className="font-semibold text-ink">{note.title}</strong>}{note.title && note.text ? '：' : ''}{note.text}
              {index === recent.length - 1 && typing.length > 0 && <Caret />}
            </motion.li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-[12px] text-ink-3">正在听…攒够一小段内容就会写下第一条笔记</p>
      )}
    </section>
  );
}
