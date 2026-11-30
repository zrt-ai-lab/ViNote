import clsx from 'clsx';
import { AlertCircle, ArrowUp, MessageCircle, Play, Quote, Sparkles, Square } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssetQuestionCitation, AssetQuestionMessage } from '../api/v2';
import { getAssetQuestions } from '../api/v2';
import { streamPost } from '../api/client';
import { spring } from '../ui/motion';
import { formatClock } from '../ui/time';
import { seekTo } from './AssetPlayer.model';
import ChatMessage from './ChatMessage';

const MAX_QUESTION_LENGTH = 4000;
const SUGGESTIONS = ['用三句话总结这条视频', '这里面最重要的概念是什么？', '有哪些可以直接上手的步骤？', '视频里提到了哪些容易踩的坑？'];

interface Props {
  assetId: string;
  disabled?: boolean;
  disabledReason?: string;
}

interface QuestionMessage extends AssetQuestionMessage {
  id: string;
  streaming?: boolean;
  error?: string;
}

interface QuestionEvent {
  type?: 'delta' | 'done' | 'error';
  content?: string;
  answer?: string;
  citations?: AssetQuestionCitation[];
}

function isCitation(value: unknown): value is AssetQuestionCitation {
  if (!value || typeof value !== 'object') return false;
  const citation = value as Partial<AssetQuestionCitation>;
  return typeof citation.start_ms === 'number'
    && Number.isFinite(citation.start_ms)
    && typeof citation.end_ms === 'number'
    && Number.isFinite(citation.end_ms)
    && typeof citation.quote === 'string'
    && (citation.label === undefined || typeof citation.label === 'string');
}

function normalizeHistory(messages: unknown): QuestionMessage[] {
  if (!Array.isArray(messages)) return [];
  return messages.flatMap((value, index) => {
    if (!value || typeof value !== 'object') return [];
    const message = value as Partial<AssetQuestionMessage>;
    if (message.role !== 'user' && message.role !== 'assistant') return [];
    if (typeof message.content !== 'string') return [];
    const citations = Array.isArray(message.citations) ? message.citations.filter(isCitation) : undefined;
    return [{ id: 'history-' + index, role: message.role, content: message.content, citations }];
  });
}

function citationMap(citations?: AssetQuestionCitation[]): Record<string, number> | undefined {
  if (!citations?.length) return undefined;
  return Object.fromEntries(citations.filter((citation) => citation.label).map((citation) => [citation.label as string, citation.start_ms]));
}

function CitationList({ citations }: { citations: AssetQuestionCitation[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!citations.length) return null;
  const visible = expanded ? citations : citations.slice(0, 3);
  return (
    <section className="mt-3" aria-label="引用片段">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-3"><Quote size={11} />原文出处 · {citations.length}</p>
      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {visible.map((citation, index) => (
          <motion.button
            key={(citation.segment_id || 'citation') + ':' + citation.start_ms + ':' + index}
            type="button" onClick={() => seekTo(citation.start_ms)}
            initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: index * 0.04 }}
            className="group flex items-start gap-2 rounded-[12px] bg-[color-mix(in_oklab,var(--color-chat)_6%,var(--color-card))] px-2.5 py-2 text-left ring-1 ring-[color-mix(in_oklab,var(--color-chat)_14%,transparent)] transition hover:ring-[color-mix(in_oklab,var(--color-chat)_40%,transparent)]"
          >
            <span className="timecode mt-px inline-flex shrink-0 items-center gap-1 rounded-full bg-card px-1.5 py-0.5 text-[10.5px] font-semibold text-chat shadow-[0_1px_2px_rgb(18_23_38/0.06)]">
              <Play size={8} fill="currentColor" />{citation.label ? citation.label + ' · ' : ''}{formatClock(citation.start_ms)}
            </span>
            <span className="line-clamp-2 text-[12px] leading-5 text-ink-2 group-hover:text-ink">{citation.quote}</span>
          </motion.button>
        ))}
      </div>
      {citations.length > 3 && (
        <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-1.5 text-[11.5px] font-semibold text-chat">
          {expanded ? '收起' : '展开其余 ' + (citations.length - 3) + ' 条'}
        </button>
      )}
    </section>
  );
}

export default function AssetQuestionPanel({ assetId, disabled = false, disabledReason }: Props) {
  const [messages, setMessages] = useState<QuestionMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [streaming, setStreaming] = useState(false);
  const stream = useRef<AbortController | null>(null);
  const completed = useRef(false);
  const transcript = useRef<HTMLDivElement | null>(null);
  const followBottom = useRef(false);

  const updateMessage = useCallback((id: string, update: (message: QuestionMessage) => QuestionMessage) => {
    setMessages((current) => current.map((message) => message.id === id ? update(message) : message));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    stream.current?.abort();
    stream.current = null;

    getAssetQuestions(assetId, controller.signal)
      .then((history) => {
        if (!controller.signal.aborted) setMessages(normalizeHistory(history.messages));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : '问答历史加载失败');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      stream.current?.abort();
      stream.current = null;
    };
  }, [assetId]);

  useEffect(() => {
    if (!followBottom.current) return;
    const element = transcript.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, streaming]);

  const cancel = useCallback(() => {
    stream.current?.abort();
    stream.current = null;
    setStreaming(false);
    setMessages((current) => current.map((message) => message.streaming
      ? { ...message, streaming: false, error: '已取消本次回答' }
      : message));
  }, []);

  const ask = useCallback(() => {
    const question = draft.trim();
    if (!question || question.length > MAX_QUESTION_LENGTH || disabled || loading || streaming) return;

    const userId = 'question-user-' + Date.now();
    const assistantId = 'question-assistant-' + Date.now();
    const endpoint = '/api/v2/assets/' + encodeURIComponent(assetId) + '/questions/stream';
    completed.current = false;
    followBottom.current = true;
    setDraft('');
    setStreaming(true);
    setMessages((current) => [...current,
      { id: userId, role: 'user', content: question },
      { id: assistantId, role: 'assistant', content: '', streaming: true },
    ]);

    const finish = (error?: string) => {
      stream.current = null;
      setStreaming(false);
      if (error) updateMessage(assistantId, (message) => ({ ...message, streaming: false, error }));
      else updateMessage(assistantId, (message) => ({ ...message, streaming: false }));
    };

    stream.current = streamPost(endpoint, { question }, (raw) => {
      const event = raw as QuestionEvent;
      if (event.type === 'delta' && typeof event.content === 'string') {
        updateMessage(assistantId, (message) => ({ ...message, content: message.content + event.content }));
      } else if (event.type === 'done') {
        completed.current = true;
        updateMessage(assistantId, (message) => ({
          ...message,
          content: typeof event.answer === 'string' ? event.answer : message.content,
          citations: Array.isArray(event.citations) ? event.citations.filter(isCitation) : [],
          streaming: false,
        }));
        stream.current = null;
        setStreaming(false);
      } else if (event.type === 'error') {
        completed.current = true;
        finish(event.content || '回答失败，请稍后重试');
      }
    }, () => {
      if (!completed.current) finish('连接已中断，回答可能不完整。');
    }, (error) => {
      finish(error.message || '回答失败，请稍后重试');
    });
  }, [assetId, disabled, draft, loading, streaming, updateMessage]);

  return (
    <section className="hue-chat flex h-full min-h-[min(76vh,720px)] flex-col overflow-hidden rounded-[22px] bg-card shadow-card ring-1 ring-line" aria-labelledby="asset-question-heading">
      <div className="flex items-center justify-between gap-3 border-b border-line-2 px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="hue-tile h-8 w-8 rounded-[10px]"><MessageCircle size={15} strokeWidth={2.2} /></span>
          <div className="min-w-0">
            <h2 id="asset-question-heading" className="title-font text-[15.5px] font-semibold text-ink">视频对话</h2>
            <p className="truncate text-[11.5px] text-ink-3">基于这条视频的原文回答，引用可以点回播放</p>
          </div>
        </div>
        {messages.length > 0 && <span className="hue-chip">{Math.ceil(messages.length / 2)} 轮</span>}
      </div>

      <div
        ref={transcript}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-5"
        role="log"
        aria-live="polite"
        aria-label="资产问答记录"
        onScroll={(event) => {
          const element = event.currentTarget;
          followBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 48;
        }}
      >
        {loadError && <p role="alert" className="mb-4 flex items-start gap-2 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_9%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger"><AlertCircle size={15} className="mt-0.5 shrink-0" />{loadError}</p>}
        {loading ? (
          <div className="space-y-4" role="status" aria-label="正在加载问答历史">
            <div className="skeleton ml-auto h-10 w-1/2" /><div className="skeleton h-24 w-4/5" /><div className="skeleton ml-auto h-10 w-2/5" />
          </div>
        ) : messages.length === 0 && !loadError ? (
          <div className="flex min-h-[340px] flex-col items-center justify-center text-center">
            <div className="relative mb-5 h-20 w-20">
              <span className="absolute inset-0 rounded-[26px] hue-soft animate-breathe" />
              <span className="hue-tile absolute inset-[14px] rounded-[16px] animate-float"><Sparkles size={22} /></span>
            </div>
            <p className="title-font text-[17px] font-semibold text-ink">问问这条视频</p>
            <p className="mt-1.5 max-w-sm text-[12.5px] leading-6 text-ink-3">{disabledReason || '答案只来自这条视频的原文，并标出出处时间点。'}</p>
            {!disabled && (
              <div className="mt-6 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((item, index) => (
                  <motion.button
                    key={item} type="button" onClick={() => setDraft(item)}
                    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.soft, delay: 0.05 * index }}
                    className="rounded-[14px] bg-paper/70 px-3.5 py-2.5 text-left text-[12.5px] text-ink-2 ring-1 ring-line-2 transition hover:bg-card hover:text-ink hover:shadow-card"
                  >
                    {item}
                  </motion.button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-[860px] space-y-6">
            <AnimatePresence initial={false}>
              {messages.map((message) => (
                <motion.div key={message.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring.soft}>
                  <ChatMessage role={message.role} content={message.content} isStreaming={message.streaming} streamingLabel="正在阅读视频原文…" citations={citationMap(message.citations)}>
                    {message.role === 'assistant' && message.citations && <CitationList citations={message.citations} />}
                    {message.error && <p role="alert" className="mt-3 flex items-start gap-2 text-[12.5px] text-danger"><AlertCircle size={15} className="mt-0.5 shrink-0" />{message.error}</p>}
                  </ChatMessage>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      <form className="border-t border-line-2 bg-paper/40 p-3.5" onSubmit={(event) => { event.preventDefault(); ask(); }}>
        <div className={clsx('prism-ring flex items-end gap-2 rounded-[18px] bg-card p-1.5 shadow-card', (disabled || loading) && 'opacity-70')}>
          <textarea
            aria-label="向当前资产提问"
            value={draft}
            maxLength={MAX_QUESTION_LENGTH}
            rows={1}
            disabled={disabled || loading || streaming}
            onChange={(event) => {
              setDraft(event.target.value);
              event.currentTarget.style.height = 'auto';
              event.currentTarget.style.height = Math.min(160, event.currentTarget.scrollHeight) + 'px';
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                ask();
              }
            }}
            placeholder={disabledReason || '问这条视频里的任何问题…'}
            className="max-h-40 min-h-[42px] min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-[14px] leading-6 text-ink outline-none placeholder:text-ink-4 disabled:cursor-not-allowed"
          />
          {streaming ? (
            <button type="button" onClick={cancel} className="btn btn-secondary btn-md btn-icon shrink-0" aria-label="取消回答"><Square size={14} fill="currentColor" /></button>
          ) : (
            <button type="submit" disabled={disabled || loading || !draft.trim()} className="btn btn-hue btn-md btn-icon shrink-0" aria-label="提问"><ArrowUp size={17} strokeWidth={2.4} /></button>
          )}
        </div>
        <p className="mt-2 flex items-center justify-between px-1 text-[11px] text-ink-4">
          <span>{streaming ? '正在生成回答，可随时停止' : <><span className="kbd">Enter</span> 发送 · <span className="kbd">Shift</span>+<span className="kbd">Enter</span> 换行</>}</span>
          <span className="num">{draft.length ? draft.length + ' / ' + MAX_QUESTION_LENGTH : ''}</span>
        </p>
      </form>
    </section>
  );
}
