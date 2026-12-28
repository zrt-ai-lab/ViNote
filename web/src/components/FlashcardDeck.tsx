import clsx from 'clsx';
import { Check, CircleAlert, CircleHelp, GraduationCap, ImageDown, Layers3, Play, RotateCcw, Sparkles, X, type LucideIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { generateFlashcards, reviewFlashcard, type AssetDetail, type Flashcard, type ReviewState, type Segment } from '../api/v2';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { spring } from '../ui/motion';
import { SegmentedTabs } from '../ui/SegmentedTabs';
import { formatClock } from '../ui/time';
import { seekTo } from './AssetPlayer.model';
import FlashcardPoster from './FlashcardPoster';
import { toast } from './toastStore';

type Filter = 'all' | Flashcard['review_state'];

const STATE_META: Record<Flashcard['review_state'], { label: string; hue: string }> = {
  new: { label: '待复习', hue: 'hue-brand' },
  remembered: { label: '记住了', hue: 'hue-success' },
  unsure: { label: '有点模糊', hue: 'hue-warning' },
  forgotten: { label: '忘了', hue: 'hue-danger' },
};

const RATINGS: { state: ReviewState; label: string; hue: string; icon: LucideIcon; key: string }[] = [
  { state: 'forgotten', label: '忘了', hue: 'hue-danger', icon: X, key: '1' },
  { state: 'unsure', label: '模糊', hue: 'hue-warning', icon: CircleHelp, key: '2' },
  { state: 'remembered', label: '记住了', hue: 'hue-success', icon: Check, key: '3' },
];

const ORDER: Record<Flashcard['review_state'], number> = { forgotten: 0, unsure: 1, new: 2, remembered: 3 };
const flip = { type: 'spring', stiffness: 230, damping: 21, mass: 0.9 } as const;
const flyOff = {
  exit: (value: number) => ({
    x: value * 520, y: value === 0 ? -380 : 40, rotate: value * 16, opacity: 0,
    transition: { duration: 0.45, ease: [0.4, 0, 0.2, 1] as [number, number, number, number] },
  }),
};

const CARD_KIND: Record<string, string> = {
  概念: 'tone hue-transcript', 原理: 'tone hue-chat', 方法: 'tone hue-map',
  对比: 'tone hue-cards', 误区: 'tone hue-danger', 数据: 'tone hue-success',
  结论: 'tone hue-ink',
};

function isDue(card: Flashcard): boolean {
  if (!card.next_review_at) return card.review_state === 'new';
  const stamp = Date.parse(card.next_review_at.replace(' ', 'T') + 'Z');
  return Number.isNaN(stamp) || stamp <= Date.now();
}

function scheduleHint(card: Flashcard): string | null {
  if (!card.next_review_at) return null;
  const stamp = Date.parse(card.next_review_at.replace(' ', 'T') + 'Z');
  if (Number.isNaN(stamp)) return null;
  const days = (stamp - Date.now()) / 86400000;
  if (days <= 0) return '今天该复习';
  if (days < 1.5) return '明天再看';
  return Math.round(days) + ' 天后再看';
}

function sourceText(segment: Segment | null | undefined) {
  return segment ? (segment.edited_text || segment.text) : '';
}

interface CardProps {
  card: Flashcard;
  index: number;
  source: Segment | null;
  canSeek: boolean;
  onReview: (card: Flashcard, state: ReviewState) => Promise<void>;
  onShare: () => void;
}

function FlipCard({ card, index, source, canSeek, onReview, onShare }: CardProps) {
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState<ReviewState | null>(null);
  const meta = STATE_META[card.review_state];
  const rate = async (state: ReviewState) => {
    setBusy(state);
    try { await onReview(card, state); setFlipped(false); } finally { setBusy(null); }
  };
  return (
    <motion.div layout="position" transition={spring.soft} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="[perspective:1400px]">
      <motion.div animate={{ rotateY: flipped ? 180 : 0 }} transition={flip} className="relative grid h-[316px]" style={{ transformStyle: 'preserve-3d' }}>
        <div
          role="button" tabIndex={0} aria-label={'翻转卡片：' + card.question} aria-hidden={flipped}
          onClick={() => setFlipped(true)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setFlipped(true); } }}
          style={{ gridArea: '1 / 1', backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
          className="group relative flex h-full cursor-pointer flex-col overflow-hidden rounded-[20px] bg-card p-5 shadow-card ring-1 ring-line transition-shadow duration-300 hover:shadow-lift"
        >
          <span className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-cards via-[#e3a74d] to-export opacity-80" />
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="num text-[13px] font-semibold text-ink-4">#{String(index + 1).padStart(2, '0')}</span>
              {card.kind && <span className={clsx('rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold', CARD_KIND[card.kind] ?? CARD_KIND.结论)}>{card.kind}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <button
                type="button" onClick={(event) => { event.stopPropagation(); onShare(); }} tabIndex={flipped ? -1 : 0}
                title="导出成图片" aria-label="导出知识卡片图片"
                className="flex h-7 items-center gap-1 rounded-[9px] bg-paper-2 px-2 text-[11px] font-semibold text-ink-3 transition hover:text-export"
              ><ImageDown size={12} />出图</button>
              <span className={clsx('hue-chip', meta.hue)} title={scheduleHint(card) ?? undefined}>{meta.label}</span>
            </span>
          </div>
          <p className="title-font mt-4 line-clamp-4 text-[16.5px] font-semibold leading-7 text-ink">{card.question}</p>
          {((card.points?.length ?? 0) > 0 || card.example) && (
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium text-ink-3">
              {(card.points?.length ?? 0) > 0 && <span className="rounded-full bg-paper-2 px-2 py-0.5">先想一想 · {card.points?.length} 个要点</span>}
              {card.example && <span className="rounded-full bg-paper-2 px-2 py-0.5">附例子</span>}
            </div>
          )}
          {source && (
            <p className="mt-auto line-clamp-2 border-l-2 border-line pl-3 text-[12px] leading-5 text-ink-4">「{sourceText(source)}」</p>
          )}
          <div className={clsx('flex items-center justify-between pt-4 text-[11.5px] text-ink-3', !source && 'mt-auto')}>
            {scheduleHint(card) && <span className="mr-auto pr-2 text-[11px] text-ink-4">{scheduleHint(card)}</span>}
            {source ? (
              <button
                type="button" disabled={!canSeek}
                onClick={(event) => { event.stopPropagation(); seekTo(source.start_ms); }}
                className="timecode inline-flex items-center gap-1 rounded-full bg-paper-2 px-2 py-0.5 transition-colors enabled:hover:text-transcript"
              >
                <Play size={10} fill="currentColor" />{formatClock(source.start_ms)}
              </button>
            ) : <span />}
            <span className="inline-flex items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100"><RotateCcw size={11} />点击翻面</span>
          </div>
        </div>

        <div
          aria-hidden={!flipped}
          style={{ gridArea: '1 / 1', backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
          className="relative flex h-full flex-col overflow-hidden rounded-[20px] bg-gradient-to-br from-[color-mix(in_oklab,var(--color-cards)_9%,white)] via-card to-card p-5 shadow-card ring-1 ring-[color-mix(in_oklab,var(--color-cards)_30%,transparent)]"
        >
          <div className="flex items-center justify-between">
            <span className="eyebrow !text-cards">答案</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={onShare} tabIndex={flipped ? 0 : -1} title="导出小红书竖版图片" aria-label="导出知识卡片图片" className="flex h-7 w-7 items-center justify-center rounded-[9px] text-ink-3 transition hover:bg-paper-2 hover:text-export"><ImageDown size={14} /></button>
              <button type="button" onClick={() => setFlipped(false)} tabIndex={flipped ? 0 : -1} aria-label="翻回问题" className="flex h-7 w-7 items-center justify-center rounded-[9px] text-ink-3 transition hover:bg-paper-2 hover:text-ink"><RotateCcw size={14} /></button>
            </div>
          </div>
          <div className="no-scrollbar -mx-1 mt-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1 [mask-image:linear-gradient(to_bottom,black_88%,transparent)]">
          <p className="mt-1 whitespace-pre-wrap text-[14px] leading-7 text-ink">{card.answer}</p>
          {card.points && card.points.length > 0 && (
            <ul className="mt-2.5 space-y-1">
              {card.points.map((point) => (
                <li key={point} className="flex gap-1.5 text-[12.5px] leading-6 text-ink-2">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-cards" />{point}
                </li>
              ))}
            </ul>
          )}
          {card.example && <p className="mt-2 rounded-[10px] bg-cards/10 px-2.5 py-1.5 text-[12px] leading-5 text-ink-2">例：{card.example}</p>}
          {source && sourceText(source) !== card.answer && (
            <blockquote className="mt-3 border-l-2 border-cards/50 pl-3 text-[12px] leading-5 text-ink-3">{sourceText(source)}</blockquote>
          )}
          </div>
          <div className="flex items-center gap-1.5 pt-3">
            {RATINGS.map(({ state, label, hue, icon: Icon }) => (
              <button
                key={state} type="button" tabIndex={flipped ? 0 : -1} disabled={Boolean(busy)} onClick={() => void rate(state)}
                className={clsx('btn btn-soft btn-sm flex-1', hue, card.review_state === state && 'ring-2 ring-[color-mix(in_oklab,var(--hue)_45%,transparent)]')}
              >
                {busy === state ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon size={13} strokeWidth={2.4} />}{label}
              </button>
            ))}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

interface SessionProps {
  cards: Flashcard[];
  sources: Map<string, Segment>;
  canSeek: boolean;
  onReview: (card: Flashcard, state: ReviewState) => Promise<void>;
  onClose: () => void;
}

/** Focused review: one card at a time, keyboard first, cards fly off the stack. */
function ReviewSession({ cards, sources, canSeek, onReview, onClose }: SessionProps) {
  const [queue] = useState(() => [...cards].sort((a, b) => ORDER[a.review_state] - ORDER[b.review_state]));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [direction, setDirection] = useState(0);
  const [tally, setTally] = useState<Record<ReviewState, number>>({ forgotten: 0, unsure: 0, remembered: 0 });
  const current = queue[index];
  const done = index >= queue.length;

  const rate = useCallback((state: ReviewState) => {
    if (!current) return;
    setDirection(state === 'remembered' ? 1 : state === 'forgotten' ? -1 : 0);
    setTally((value) => ({ ...value, [state]: value[state] + 1 }));
    setFlipped(false);
    setIndex((value) => value + 1);
    void onReview(current, state).catch(() => undefined);
  }, [current, onReview]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
      if (done) return;
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setFlipped((value) => !value); return; }
      const rating = RATINGS.find((item) => item.key === event.key);
      if (rating && flipped) { event.preventDefault(); rate(rating.state); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [done, flipped, onClose, rate]);

  const source = current?.segment_id ? sources.get(current.segment_id) : undefined;
  return (
    <motion.div className="fixed inset-0 z-[70] flex flex-col items-center justify-center px-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="absolute inset-0 bg-[#111318]/70 backdrop-blur-md" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full max-w-[600px]">
        <div className="mb-5 flex items-center justify-between text-white/80">
          <span className="flex items-center gap-2 text-[13px] font-semibold"><GraduationCap size={16} />复习模式</span>
          <span className="num text-[13px]">{Math.min(index + 1, queue.length)} / {queue.length}</span>
          <button type="button" onClick={onClose} aria-label="退出复习" className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"><X size={15} /></button>
        </div>
        <div className="mb-6 h-1.5 overflow-hidden rounded-full bg-white/10">
          <motion.div className="h-full rounded-full" style={{ background: 'var(--spectrum)' }} animate={{ width: (Math.min(index, queue.length) / Math.max(1, queue.length)) * 100 + '%' }} transition={spring.soft} />
        </div>
        <div className="relative h-[360px] [perspective:1600px]">
          {!done && queue.slice(index + 1, index + 3).map((card, offset) => (
            <motion.div
              key={card.id} className="absolute inset-0 rounded-[26px] bg-card/90 shadow-float ring-1 ring-white/40"
              animate={{ y: (offset + 1) * 14, scale: 1 - (offset + 1) * 0.05, opacity: 1 - (offset + 1) * 0.3 }} transition={spring.soft}
              style={{ zIndex: 5 - offset }}
            />
          ))}
          <AnimatePresence custom={direction}>
            {current && (
              <motion.div
                key={current.id} custom={direction} variants={flyOff} exit="exit" className="absolute inset-0 z-10"
                initial={{ y: 40, scale: 0.92, opacity: 0 }}
                animate={{ y: 0, scale: 1, opacity: 1, x: 0, rotate: 0 }}
                transition={spring.bouncy}
              >
                <motion.div animate={{ rotateY: flipped ? 180 : 0 }} transition={flip} className="relative h-full" style={{ transformStyle: 'preserve-3d' }}>
                  <button
                    type="button" onClick={() => setFlipped(true)}
                    style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
                    className="absolute inset-0 flex flex-col overflow-hidden rounded-[26px] bg-card p-8 text-left shadow-float"
                  >
                    <span className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cards to-export" />
                    <span className={clsx('hue-chip w-fit', STATE_META[current.review_state].hue)}>{STATE_META[current.review_state].label}</span>
                    <span className="title-font mt-6 text-[23px] font-semibold leading-9 text-ink">{current.question}</span>
                    <span className="mt-auto flex items-center gap-2 text-[12px] text-ink-3"><span className="kbd">空格</span>翻面看答案</span>
                  </button>
                  <div
                    style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
                    className="absolute inset-0 flex flex-col overflow-hidden rounded-[26px] bg-gradient-to-br from-[color-mix(in_oklab,var(--color-cards)_9%,white)] to-card p-8 shadow-float"
                  >
                    <span className="eyebrow !text-cards">答案</span>
                    <p className="no-scrollbar mt-3 overflow-y-auto whitespace-pre-wrap text-[16px] leading-8 text-ink">{current.answer}</p>
                    {source && (
                      <button type="button" disabled={!canSeek} onClick={() => seekTo(source.start_ms)} className="timecode mt-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-paper-2 px-2.5 py-1 text-[11.5px] text-ink-3 enabled:hover:text-transcript">
                        <Play size={10} fill="currentColor" />原文 {formatClock(source.start_ms)}
                      </button>
                    )}
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
          {done && (
            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.bouncy} className="absolute inset-0 flex flex-col items-center justify-center rounded-[26px] bg-card p-8 text-center shadow-float">
              <span className="flex h-16 w-16 items-center justify-center rounded-[20px] bg-gradient-to-br from-cards to-export text-white shadow-lift"><Sparkles size={26} /></span>
              <p className="title-font mt-5 text-[22px] font-semibold text-ink">这一轮复习完成</p>
              <div className="mt-5 flex gap-3">
                {RATINGS.map(({ state, label, hue }) => (
                  <span key={state} className={clsx('flex min-w-[84px] flex-col items-center rounded-[14px] px-3 py-2', hue, 'hue-soft')}>
                    <span className="num text-[22px] font-semibold hue-text">{tally[state]}</span>
                    <span className="text-[11px] text-ink-3">{label}</span>
                  </span>
                ))}
              </div>
              <Button variant="primary" className="mt-6" onClick={onClose}>完成</Button>
            </motion.div>
          )}
        </div>
        {!done && (
          <div className="mt-7 flex items-center justify-center gap-2.5">
            {RATINGS.map(({ state, label, hue, icon: Icon, key }) => (
              <motion.button
                key={state} type="button" disabled={!flipped} onClick={() => rate(state)}
                animate={{ opacity: flipped ? 1 : 0.35, y: flipped ? 0 : 6 }} transition={spring.snappy}
                className={clsx('btn btn-lg min-w-[128px] bg-white/95 text-ink shadow-float', hue)}
              >
                <Icon size={17} className="hue-text" strokeWidth={2.4} />{label}<span className="kbd ml-1">{key}</span>
              </motion.button>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}

interface Props {
  asset: AssetDetail;
  sources: Map<string, Segment>;
  canSeek: boolean;
  disabled: boolean;
  disabledReason: string;
  onCards: (cards: Flashcard[]) => void;
  onRefresh: () => Promise<void>;
}

export default function FlashcardDeck({ asset, sources, canSeek, disabled, disabledReason, onCards, onRefresh }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [generating, setGenerating] = useState(false);
  const [session, setSession] = useState(false);
  const [poster, setPoster] = useState<number | null>(null);
  const cards = asset.flashcards;
  const counts = useMemo(() => {
    const value = { all: cards.length, new: 0, remembered: 0, unsure: 0, forgotten: 0 };
    cards.forEach((card) => { value[card.review_state] += 1; });
    return value;
  }, [cards]);
  const visible = useMemo(() => cards.map((card, index) => ({ card, index })).filter(({ card }) => filter === 'all' || card.review_state === filter), [cards, filter]);
  const mastery = cards.length ? Math.round((counts.remembered / cards.length) * 100) : 0;
  const due = useMemo(() => cards.filter(isDue), [cards]);

  const review = useCallback(async (card: Flashcard, state: ReviewState) => {
    onCards([{ ...card, review_state: state }]);
    try {
      const updated = await reviewFlashcard(asset.id, card.id, state);
      onCards([updated]);
    } catch (err) {
      onCards([card]);
      toast(err instanceof Error ? err.message : '保存复习结果失败', 'error');
      throw err;
    }
  }, [asset.id, onCards]);

  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      const result = await generateFlashcards(asset.id);
      await onRefresh();
      if (result.warning) toast(result.warning, 'info');
      else toast(result.created_count ? 'AI 提炼出 ' + result.created_count + ' 张知识卡片' : '没有提炼出新的知识点，已有卡片保留', result.created_count ? 'success' : 'info');
    } catch (err) {
      toast((err instanceof Error ? err.message : '生成失败') + '，已有卡片会保留', 'error');
    } finally { setGenerating(false); }
  };

  return (
    <section aria-labelledby="cards-heading" className="hue-cards">
      <div className="relative overflow-hidden rounded-[22px] bg-card p-5 shadow-card ring-1 ring-line sm:p-6">
        <div className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-[radial-gradient(circle,rgb(216_147_42/0.14),transparent_65%)]" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="cards-heading" className="title-font flex items-center gap-2 text-[20px] font-semibold text-ink"><Layers3 size={19} className="text-cards" />知识卡片</h2>
            <p className="mt-1 text-[12.5px] text-ink-3">AI 从原文提炼概念、原理、步骤和易错点，每张都带要点和例子；翻面回想、标记掌握，或导出成 8 种风格的图片。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {cards.length > 0 && <Button variant="secondary" icon={ImageDown} onClick={() => setPoster(0)}>导出图片</Button>}
            <Button variant="secondary" icon={Sparkles} loading={generating} disabled={disabled} onClick={() => void generate()}>{generating ? 'AI 提炼中…' : cards.length ? '重新提炼' : '生成卡片'}</Button>
            <Button variant="hue" className="hue-cards" icon={GraduationCap} disabled={!cards.length} onClick={() => setSession(true)}>{due.length ? '复习到期的 ' + due.length + ' 张' : '全部再过一遍'}</Button>
          </div>
        </div>
        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: '全部卡片', value: counts.all, hue: 'hue-cards' },
            { label: '今天待复习', value: due.length, hue: 'hue-brand' },
            { label: '记住了', value: counts.remembered, hue: 'hue-success' },
            { label: '掌握度', value: mastery, hue: 'hue-map', suffix: '%' },
          ].map((item) => (
            <div key={item.label} className={clsx('rounded-[14px] bg-paper/70 px-3.5 py-2.5', item.hue)}>
              <p className="text-[11px] font-semibold text-ink-3">{item.label}</p>
              <p className="num mt-0.5 text-[22px] font-semibold hue-text"><AnimatedNumber value={item.value} />{item.suffix}</p>
            </div>
          ))}
        </div>
        <div className="relative mt-4 h-1.5 overflow-hidden rounded-full bg-paper-2">
          <motion.div className="h-full rounded-full bg-gradient-to-r from-cards to-success" initial={{ width: 0 }} animate={{ width: mastery + '%' }} transition={spring.gentle} />
        </div>
        {asset.pipeline_failures?.cards && !generating && (
          <p role="alert" className="relative mt-4 flex flex-wrap items-center gap-2 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_9%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">
            <CircleAlert size={14} className="shrink-0" />转录后自动提炼失败：{asset.pipeline_failures.cards}
            <button type="button" onClick={() => void generate()} className="ml-auto font-semibold underline-offset-2 hover:underline">重新提炼</button>
          </p>
        )}
      </div>

      {cards.length > 0 && (
        <div className="mt-5">
          <SegmentedTabs<Filter>
            layoutId="card-filter" value={filter} onChange={setFilter} ariaLabel="按掌握程度筛选"
            items={[
              { key: 'all', label: '全部', count: counts.all },
              { key: 'new', label: '待复习', count: counts.new, hue: 'hue-brand' },
              { key: 'forgotten', label: '忘了', count: counts.forgotten, hue: 'hue-danger' },
              { key: 'unsure', label: '模糊', count: counts.unsure, hue: 'hue-warning' },
              { key: 'remembered', label: '记住了', count: counts.remembered, hue: 'hue-success' },
            ]}
          />
        </div>
      )}

      {cards.length === 0 ? (
        <div className="mt-5 rounded-[22px] border border-dashed border-line bg-card/50">
          <EmptyState
            icon={Layers3} hue="hue-cards" title={disabled ? '卡片会在转录完成后自动出现' : '还没有知识卡片'}
            description={disabled ? disabledReason : '点「生成卡片」，从原文里挑出适合复习的知识点。'}
            action={!disabled && <Button variant="hue" className="hue-cards" icon={Sparkles} loading={generating} onClick={() => void generate()}>生成卡片</Button>}
          />
        </div>
      ) : visible.length === 0 ? (
        <p className="mt-8 text-center text-[13px] text-ink-3">这个分类下没有卡片。</p>
      ) : (
        <motion.div layout className="mt-4 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map(({ card, index }) => (
            <FlipCard
              key={card.id} card={card} index={index} canSeek={canSeek}
              source={card.segment_id ? sources.get(card.segment_id) ?? null : null}
              onReview={review} onShare={() => setPoster(index)}
            />
          ))}
        </motion.div>
      )}

      <AnimatePresence>
        {session && <ReviewSession cards={due.length ? due : cards} sources={sources} canSeek={canSeek} onReview={review} onClose={() => setSession(false)} />}
      </AnimatePresence>
      {poster !== null && cards[poster] && <FlashcardPoster cards={cards} index={poster} title={asset.title} sources={sources} onClose={() => setPoster(null)} />}
    </section>
  );
}

