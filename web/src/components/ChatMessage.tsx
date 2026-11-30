import clsx from 'clsx';
import type { ReactNode } from 'react';
import MarkdownRenderer from './MarkdownRenderer';

interface Props {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: Date;
  isStreaming?: boolean;
  streamingLabel?: string;
  beforeContent?: ReactNode;
  children?: ReactNode;
  citations?: Record<string, number>;
  onCite?: (label: string) => void;
  citeText?: (label: string) => string;
}

function clock(value: Date) {
  return value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/** Mark used as the assistant avatar: the ViNote "V" inside a slowly turning prism ring. */
export function AssistantMark({ active = false, className }: { active?: boolean; className?: string }) {
  return (
    <span className={clsx('relative flex h-8 w-8 shrink-0 items-center justify-center rounded-[11px]', className)} aria-hidden="true">
      <span className={clsx('absolute inset-0 rounded-[11px] opacity-90', active && 'animate-spin-slow')} style={{ background: 'conic-gradient(from 0deg, #3c8dd8, #7467e6, #d4608c, #d8932a, #1f9e8a, #3c8dd8)' }} />
      <span className="absolute inset-[2px] rounded-[9px] bg-card" />
      <span className="title-font relative text-[13px] font-bold text-ink">V</span>
    </span>
  );
}

export default function ChatMessage({ role, content, timestamp, isStreaming, streamingLabel = '正在处理…', beforeContent, children, citations, onCite, citeText }: Props) {
  if (role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="flex max-w-[78%] flex-col items-end">
          <div className="rounded-[18px] rounded-br-[6px] bg-paper-2 px-4 py-2.5 text-[14px] leading-6 text-ink shadow-[inset_0_0_0_1px_var(--color-line-2)]">
            <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{content}</span>
          </div>
          {timestamp && <span className="mt-1 px-1 text-[10.5px] text-ink-4">{clock(timestamp)}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      <AssistantMark active={isStreaming} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {beforeContent}
        {content ? (
          <div className="text-ink"><MarkdownRenderer content={content} citations={citations} onCite={onCite} citeText={citeText} /></div>
        ) : isStreaming ? (
          <p className="flex items-center gap-2 py-1.5 text-[12.5px] text-ink-3">
            <span className="flex gap-1" aria-hidden="true">
              {[0, 1, 2].map((dot) => <span key={dot} className="h-1.5 w-1.5 rounded-full bg-ink-4" style={{ animation: 'breathe 1.2s ease-in-out infinite', animationDelay: dot * 0.16 + 's' }} />)}
            </span>
            <span className="shimmer-text font-medium">{streamingLabel}</span>
          </p>
        ) : null}
        {children}
        {timestamp && <span className="mt-2 block text-[10.5px] text-ink-4">{clock(timestamp)}</span>}
      </div>
    </div>
  );
}
