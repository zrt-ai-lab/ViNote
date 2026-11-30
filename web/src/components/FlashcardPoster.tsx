import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Download, Images, ImageDown, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Flashcard, Segment } from '../api/v2';
import { spring } from '../ui/motion';
import { paintPoster, posterData, RATIOS, THEMES, type PosterTheme, type Ratio } from '../utils/flashcardImage';
import { toast } from './toastStore';

type Props = { cards: Flashcard[]; index: number; title: string; sources: Map<string, Segment>; onClose: () => void };

const THEME_KEYS = Object.keys(THEMES) as PosterTheme[];
const STORE = 'vinote.poster';

function remembered(): { theme: PosterTheme; ratio: Ratio } {
  try {
    const value = JSON.parse(localStorage.getItem(STORE) || '{}') as { theme?: string; ratio?: string };
    return {
      theme: THEME_KEYS.includes(value.theme as PosterTheme) ? value.theme as PosterTheme : 'journal',
      ratio: value.ratio && value.ratio in RATIOS ? value.ratio as Ratio : '3:4',
    };
  } catch { return { theme: 'journal', ratio: '3:4' }; }
}

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片生成失败'))), 'image/png'));

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function FlashcardPoster({ cards, index: startIndex, title, sources, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [{ theme, ratio }, setLook] = useState(remembered);
  const [index, setIndex] = useState(startIndex);
  const [ready, setReady] = useState(false);
  const [thumbs, setThumbs] = useState<Partial<Record<PosterTheme, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const card = cards[index];
  const data = useMemo(() => card ? posterData(card, index + 1, cards.length, title, sources.get(card.segment_id ?? '') ?? null) : null, [card, index, cards.length, title, sources]);
  const base = title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 36);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => { localStorage.setItem(STORE, JSON.stringify({ theme, ratio })); }, [theme, ratio]);

  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => {
      if (!live || !canvas.current || !data) return;
      try { paintPoster(canvas.current, data, theme, ratio); setReady(true); } catch { toast('图片生成失败', 'error'); }
    });
    return () => { live = false; };
  }, [data, theme, ratio]);

  // Live miniatures of every style for the current card.
  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => {
      if (!live || !data) return;
      const next: Partial<Record<PosterTheme, string>> = {};
      const scratch = document.createElement('canvas');
      const small = document.createElement('canvas');
      const { w, h } = RATIOS[ratio];
      small.width = 216; small.height = Math.round((216 * h) / w);
      for (const key of THEME_KEYS) {
        paintPoster(scratch, data, key, ratio);
        const ctx = small.getContext('2d');
        if (!ctx) continue;
        ctx.clearRect(0, 0, small.width, small.height);
        ctx.drawImage(scratch, 0, 0, small.width, small.height);
        next[key] = small.toDataURL('image/jpeg', 0.82);
      }
      if (live) setThumbs(next);
    });
    return () => { live = false; };
  }, [data, ratio]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') setIndex((value) => Math.min(cards.length - 1, value + 1));
      if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cards.length]);

  const saveCurrent = async () => {
    if (!canvas.current || busy) return;
    setBusy('one');
    try { save(await toBlob(canvas.current), base + '-卡片' + String(index + 1).padStart(2, '0') + '-' + THEMES[theme].name + '.png'); }
    catch { toast('图片生成失败', 'error'); } finally { setBusy(null); }
  };

  const saveAll = async () => {
    if (busy) return;
    setBusy('all');
    try {
      const scratch = document.createElement('canvas');
      for (let i = 0; i < cards.length; i += 1) {
        const item = cards[i];
        paintPoster(scratch, posterData(item, i + 1, cards.length, title, sources.get(item.segment_id ?? '') ?? null), theme, ratio);
        save(await toBlob(scratch), base + '-卡片' + String(i + 1).padStart(2, '0') + '-' + THEMES[theme].name + '.png');
        await new Promise((resolve) => window.setTimeout(resolve, 260));
      }
      toast('已导出 ' + cards.length + ' 张「' + THEMES[theme].name + '」卡片', 'success');
    } catch { toast('批量导出中断，请重试', 'error'); } finally { setBusy(null); }
  };

  if (!card) return null;
  return (
    <dialog
      ref={dialog} aria-labelledby="poster-heading" onCancel={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed inset-0 m-auto max-h-[96dvh] w-[min(96vw,1180px)] overflow-visible bg-transparent p-0 backdrop:bg-[#111318]/65 backdrop:backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring.bouncy}
        className="glass-strong grid max-h-[94dvh] overflow-hidden rounded-[28px] lg:grid-cols-[minmax(0,1fr)_380px]"
      >
        <div className="relative flex min-h-0 flex-col items-center justify-center gap-4 bg-[radial-gradient(circle_at_30%_15%,rgba(255,255,255,0.9),transparent_55%),linear-gradient(160deg,#eceae4,#dcd9d0)] p-6">
          <motion.canvas
            key={theme + ratio} ref={canvas} initial={{ opacity: 0, scale: 0.97, rotate: -0.6 }} animate={{ opacity: ready ? 1 : 0.4, scale: 1, rotate: 0 }} transition={spring.soft}
            aria-label={'分享图片预览：' + card.question}
            className="block max-h-[min(74dvh,820px)] max-w-full rounded-[14px] shadow-[0_30px_60px_-30px_rgba(17,19,24,0.55),0_8px_18px_-8px_rgba(17,19,24,0.3)]"
          />
          <div className="flex items-center gap-1 rounded-full bg-black/60 p-1 text-white backdrop-blur-md">
            <button type="button" disabled={!index} onClick={() => setIndex(index - 1)} aria-label="上一张卡片" className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/15 disabled:opacity-35"><ChevronLeft size={16} /></button>
            <span className="num min-w-[64px] text-center text-[12.5px]">{index + 1} / {cards.length}</span>
            <button type="button" disabled={index + 1 >= cards.length} onClick={() => setIndex(index + 1)} aria-label="下一张卡片" className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/15 disabled:opacity-35"><ChevronRight size={16} /></button>
          </div>
        </div>
        <div className="flex min-h-0 flex-col p-5 sm:p-6">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="poster-heading" className="title-font flex items-center gap-2 text-[18px] font-semibold text-ink"><ImageDown size={17} className="text-export" />导出卡片图片</h2>
              <p className="mt-1 text-[12px] text-ink-3">{RATIOS[ratio].label} · {RATIOS[ratio].w} × {RATIOS[ratio].h} PNG · ← → 切换卡片</p>
            </div>
            <button type="button" onClick={onClose} aria-label="关闭" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-3 transition hover:bg-paper-2 hover:text-ink"><X size={16} /></button>
          </div>
          <div className="mt-4 flex gap-1 rounded-[12px] bg-paper-2 p-1" role="radiogroup" aria-label="图片比例">
            {(Object.keys(RATIOS) as Ratio[]).map((key) => (
              <button key={key} type="button" role="radio" aria-checked={ratio === key} onClick={() => setLook((look) => ({ ...look, ratio: key }))}
                className={clsx('flex-1 rounded-[9px] py-1.5 text-[12px] font-semibold transition', ratio === key ? 'bg-card text-ink shadow-card' : 'text-ink-3 hover:text-ink')}>
                {RATIOS[key].label}
              </button>
            ))}
          </div>
          <p className="eyebrow mt-5">风格 · {THEME_KEYS.length} 种</p>
          <div className="no-scrollbar mt-2 grid min-h-0 flex-1 grid-cols-4 content-start gap-2.5 overflow-y-auto pb-1" role="radiogroup" aria-label="图片风格">
            {THEME_KEYS.map((key) => {
              const active = key === theme;
              const meta = THEMES[key];
              return (
                <button key={key} type="button" role="radio" aria-checked={active} title={meta.name + ' · ' + meta.hint}
                  onClick={() => setLook((look) => ({ ...look, theme: key }))}
                  className="group text-left">
                  <span className={clsx('relative block overflow-hidden rounded-[10px] ring-1 transition duration-300 [transition-timing-function:var(--ease-bounce)] group-hover:-translate-y-0.5', active ? 'ring-2 ring-export ring-offset-2 ring-offset-card' : 'ring-line')}
                    style={{ aspectRatio: RATIOS[ratio].w + ' / ' + RATIOS[ratio].h, background: 'linear-gradient(150deg,' + meta.swatch[0] + ' 60%,' + meta.swatch[2] + ')' }}>
                    {thumbs[key] && <img src={thumbs[key]} alt="" className="absolute inset-0 h-full w-full object-cover" />}
                  </span>
                  <span className={clsx('mt-1 block truncate text-center text-[11px]', active ? 'font-semibold text-ink' : 'text-ink-3')}>{meta.name}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 space-y-2 border-t border-line/70 pt-4">
            <button type="button" disabled={!ready || busy !== null} onClick={() => void saveCurrent()} className="btn btn-hue btn-lg hue-export w-full disabled:opacity-60">
              <Download size={17} />{busy === 'one' ? '生成中…' : '保存这张 PNG'}
            </button>
            {cards.length > 1 && (
              <button type="button" disabled={busy !== null} onClick={() => void saveAll()} className="btn btn-secondary btn-md w-full disabled:opacity-60">
                <Images size={15} />{busy === 'all' ? '正在逐张导出…' : '整套导出 ' + cards.length + ' 张（同一风格）'}
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </dialog>
  );
}

