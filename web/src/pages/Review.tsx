import clsx from 'clsx';
import { ArrowRight, CalendarCheck, Check, CircleHelp, GraduationCap, Layers3, Play, Sparkles, X, type LucideIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getReviewQueue, getReviewSummary, rateCard, type Flashcard, type ReviewState, type ReviewSummary } from '../api/v2';
import { toast } from '../components/toastStore';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { Button } from '../ui/Button';
import { spring } from '../ui/motion';
import { formatClock } from '../ui/time';
import { splitTitle } from '../ui/title';

const RATINGS: { state: ReviewState; label: string; hint: string; hue: string; icon: LucideIcon; key: string }[] = [
  { state: 'forgotten', label: '忘了', hint: '明天再看', hue: 'hue-danger', icon: X, key: '1' },
  { state: 'unsure', label: '模糊', hint: '3 天后', hue: 'hue-warning', icon: CircleHelp, key: '2' },
  { state: 'remembered', label: '记住了', hint: '间隔拉长', hue: 'hue-success', icon: Check, key: '3' },
];
const flip = { type: 'spring', stiffness: 230, damping: 21, mass: 0.9 } as const;

function assetLink(card: Flashcard) {
  const base = '/assets/' + encodeURIComponent(card.asset_id);
  return card.start_ms != null ? base + '?t=' + card.start_ms : base + '?view=cards';
}

export default function Review() {
  const [params] = useSearchParams();
  const assetId = params.get('asset') ?? undefined;
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [queue, setQueue] = useState<Flashcard[] | null>(null);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [direction, setDirection] = useState(0);
  const [tally, setTally] = useState<Record<ReviewState, number>>({ forgotten: 0, unsure: 0, remembered: 0 });

  const fetchRound = useCallback(() => Promise.all([getReviewSummary(), getReviewQueue(30, assetId)]), [assetId]);
  const startRound = useCallback(([nextSummary, nextQueue]: [ReviewSummary, Flashcard[]]) => {
    setSummary(nextSummary); setQueue(nextQueue);
    setIndex(0); setFlipped(false); setTally({ forgotten: 0, unsure: 0, remembered: 0 });
  }, []);
  const load = useCallback(() => {
    fetchRound().then(startRound).catch((err: unknown) => { setQueue([]); toast(err instanceof Error ? err.message : '读取复习队列失败', 'error'); });
  }, [fetchRound, startRound]);
  useEffect(() => {
    let live = true;
    fetchRound().then((round) => { if (live) startRound(round); }).catch((err: unknown) => {
      if (!live) return;
      setQueue([]); toast(err instanceof Error ? err.message : '读取复习队列失败', 'error');
    });
    return () => { live = false; };
  }, [fetchRound, startRound]);

  const current = queue?.[index];
  const done = Boolean(queue) && index >= (queue?.length ?? 0);

  const rate = useCallback((state: ReviewState) => {
    if (!current) return;
    setDirection(state === 'remembered' ? 1 : state === 'forgotten' ? -1 : 0);
    setTally((value) => ({ ...value, [state]: value[state] + 1 }));
    setFlipped(false);
    setIndex((value) => value + 1);
    rateCard(current.id, state).then(() => getReviewSummary().then(setSummary)).catch((err: unknown) => toast(err instanceof Error ? err.message : '保存复习结果失败', 'error'));
  }, [current]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!current || (event.target as HTMLElement | null)?.closest('input,textarea')) return;
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setFlipped((value) => !value); return; }
      const rating = RATINGS.find((item) => item.key === event.key);
      if (rating && flipped) { event.preventDefault(); rate(rating.state); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, flipped, rate]);

  const total = queue?.length ?? 0;
  return (
    <div className="mx-auto w-full max-w-[1180px] px-5 pb-28 pt-8 sm:px-8 lg:px-12 lg:pt-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-[12px] font-semibold text-ink-3"><span className="hue-dot hue-cards" />REVIEW</p>
          <h1 className="title-font mt-2 flex items-center gap-2.5 text-[30px] font-semibold leading-tight text-ink"><GraduationCap size={26} className="text-cards" />今日复习</h1>
          <p className="mt-1.5 max-w-2xl text-[13px] leading-6 text-ink-2">只出现今天该复习的卡片。记住了的间隔会越拉越长（7 天、14 天、28 天…），忘了的明天再来，模糊的 3 天后。</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: '今天待复习', value: summary?.due ?? 0, hue: 'hue-cards' },
            { label: '已掌握', value: summary?.learned ?? 0, hue: 'hue-success' },
            { label: '全部卡片', value: summary?.total ?? 0, hue: 'hue-ink' },
          ].map((item) => (
            <div key={item.label} className={clsx('min-w-[96px] rounded-[14px] bg-card px-3.5 py-2.5 ring-1 ring-line', item.hue)}>
              <p className="text-[11px] font-semibold text-ink-3">{item.label}</p>
              <p className="num mt-0.5 text-[22px] font-semibold hue-text"><AnimatedNumber value={item.value} /></p>
            </div>
          ))}
        </div>
      </header>

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <section aria-label="复习卡片">
          {queue && total > 0 && !done && (
            <div className="mb-4 flex items-center gap-3 text-[12px] text-ink-3">
              <span className="num font-semibold text-ink">{Math.min(index + 1, total)} / {total}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper-2">
                <motion.div className="h-full rounded-full bg-gradient-to-r from-cards to-success" animate={{ width: (index / Math.max(1, total)) * 100 + '%' }} transition={spring.soft} />
              </div>
            </div>
          )}
          <div className="relative h-[400px] [perspective:1600px]">
            {!queue && <div className="skeleton h-full rounded-[26px]" />}
            {queue && !done && queue.slice(index + 1, index + 3).map((card, offset) => (
              <motion.div key={card.id} className="absolute inset-0 rounded-[26px] bg-card/90 shadow-card ring-1 ring-line"
                animate={{ y: (offset + 1) * 14, scale: 1 - (offset + 1) * 0.05, opacity: 1 - (offset + 1) * 0.3 }} transition={spring.soft} style={{ zIndex: 5 - offset }} />
            ))}
            <AnimatePresence custom={direction}>
              {current && (
                <motion.div
                  key={current.id} custom={direction} className="absolute inset-0 z-10"
                  initial={{ y: 40, scale: 0.92, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1, x: 0, rotate: 0 }}
                  exit={{ x: direction * 520, y: direction === 0 ? -380 : 40, rotate: direction * 16, opacity: 0, transition: { duration: 0.45, ease: [0.4, 0, 0.2, 1] } }}
                  transition={spring.bouncy}
                >
                  <motion.div animate={{ rotateY: flipped ? 180 : 0 }} transition={flip} className="relative h-full" style={{ transformStyle: 'preserve-3d' }}>
                    <button type="button" onClick={() => setFlipped(true)} style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
                      className="absolute inset-0 flex flex-col overflow-hidden rounded-[26px] bg-card p-8 text-left shadow-float ring-1 ring-line">
                      <span className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cards to-export" />
                      <span className="flex items-center gap-2 text-[11.5px] text-ink-3">
                        {current.kind && <span className="rounded-[6px] bg-paper-2 px-1.5 py-0.5 font-semibold text-ink-2">{current.kind}</span>}
                        <span className="truncate">{splitTitle(current.asset_title ?? '').main}</span>
                      </span>
                      <span className="title-font mt-6 text-[23px] font-semibold leading-9 text-ink">{current.question}</span>
                      {(current.points?.length ?? 0) > 0 && <span className="mt-4 w-fit rounded-full bg-paper-2 px-2.5 py-1 text-[11.5px] text-ink-3">先想一想 · {current.points?.length} 个要点</span>}
                      <span className="mt-auto flex items-center gap-2 text-[12px] text-ink-3"><span className="kbd">空格</span>翻面看答案</span>
                    </button>
                    <div style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}
                      className="absolute inset-0 flex flex-col overflow-hidden rounded-[26px] bg-gradient-to-br from-[color-mix(in_oklab,var(--color-cards)_9%,var(--color-card))] to-card p-8 shadow-float ring-1 ring-line">
                      <span className="eyebrow !text-cards">答案</span>
                      <div className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto">
                        <p className="whitespace-pre-wrap text-[16px] leading-8 text-ink">{current.answer}</p>
                        {(current.points?.length ?? 0) > 0 && (
                          <ul className="mt-3 space-y-1.5">
                            {current.points?.map((point) => <li key={point} className="flex gap-2 text-[13.5px] leading-6 text-ink-2"><span className="mt-2.5 h-1 w-1 shrink-0 rounded-full bg-cards" />{point}</li>)}
                          </ul>
                        )}
                        {current.example && <p className="mt-3 rounded-[12px] bg-cards/10 px-3 py-2 text-[13px] leading-6 text-ink-2">例：{current.example}</p>}
                      </div>
                      <Link to={assetLink(current)} className="timecode mt-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-paper-2 px-2.5 py-1 text-[11.5px] text-ink-3 hover:text-transcript">
                        <Play size={10} fill="currentColor" />回到原片{current.start_ms != null ? ' ' + formatClock(current.start_ms) : ''}
                      </Link>
                    </div>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
            {queue && (done || total === 0) && (
              <motion.div initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.bouncy}
                className="absolute inset-0 flex flex-col items-center justify-center rounded-[26px] bg-card p-8 text-center shadow-card ring-1 ring-line">
                <span className="flex h-16 w-16 items-center justify-center rounded-[20px] bg-gradient-to-br from-cards to-export text-white shadow-lift">{total === 0 ? <CalendarCheck size={26} /> : <Sparkles size={26} />}</span>
                <p className="title-font mt-5 text-[22px] font-semibold text-ink">{total === 0 ? '今天没有要复习的卡片' : '这一轮复习完成'}</p>
                <p className="mt-2 max-w-sm text-[13px] leading-6 text-ink-3">{total === 0 ? '新视频转录完成后会自动生成知识卡片，到期的卡片会出现在这里。' : '每张卡片已经按你的掌握程度排好了下次复习时间。'}</p>
                {total > 0 && (
                  <div className="mt-5 flex gap-3">
                    {RATINGS.map(({ state, label, hue }) => (
                      <span key={state} className={clsx('flex min-w-[84px] flex-col items-center rounded-[14px] px-3 py-2 hue-soft', hue)}>
                        <span className="num text-[22px] font-semibold hue-text">{tally[state]}</span>
                        <span className="text-[11px] text-ink-3">{label}</span>
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-6 flex gap-2">
                  {total > 0 && (summary?.due ?? 0) > 0 && <Button variant="primary" icon={ArrowRight} onClick={load}>再来一轮（{summary?.due} 张）</Button>}
                  <Link to="/library?view=cards" className="btn btn-secondary btn-md"><Layers3 size={15} />去视频知识库</Link>
                </div>
              </motion.div>
            )}
          </div>
          {current && (
            <div className="mt-7 flex items-center justify-center gap-2.5">
              {RATINGS.map(({ state, label, hint, hue, icon: Icon, key }) => (
                <motion.button key={state} type="button" disabled={!flipped} onClick={() => rate(state)}
                  animate={{ opacity: flipped ? 1 : 0.4, y: flipped ? 0 : 6 }} transition={spring.snappy}
                  className={clsx('btn btn-lg min-w-[132px] flex-col !gap-0 !py-2 bg-card text-ink shadow-card ring-1 ring-line', hue)}>
                  <span className="flex items-center gap-1.5"><Icon size={16} className="hue-text" strokeWidth={2.4} />{label}<span className="kbd ml-1">{key}</span></span>
                  <span className="text-[10.5px] font-normal text-ink-4">{hint}</span>
                </motion.button>
              ))}
            </div>
          )}
        </section>

        <aside className="rounded-[20px] bg-card p-4 shadow-card ring-1 ring-line">
          <p className="eyebrow">按视频</p>
          {(summary?.by_asset.length ?? 0) === 0 && <p className="mt-3 text-[12.5px] text-ink-3">没有到期的卡片。</p>}
          <div className="mt-2 space-y-1">
            {assetId && <Link to="/review" className="block rounded-[10px] px-2.5 py-2 text-[12.5px] font-semibold text-brand hover:bg-paper-2">← 全部视频</Link>}
            {summary?.by_asset.map((item) => (
              <Link key={item.asset_id} to={'/review?asset=' + encodeURIComponent(item.asset_id)}
                className={clsx('flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12.5px] transition hover:bg-paper-2', assetId === item.asset_id ? 'bg-paper-2 font-semibold text-ink' : 'text-ink-2')}>
                <span className="truncate" title={item.title}>{splitTitle(item.title).main}</span>
                <span className="num shrink-0 rounded-full bg-cards/15 px-2 text-[11px] font-semibold text-cards">{item.due}</span>
              </Link>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
