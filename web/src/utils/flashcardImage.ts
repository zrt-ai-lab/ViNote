import type { Flashcard, Segment } from '../api/v2';

/** Share-image renderer for knowledge cards. Every theme paints its own layout on one canvas. */

export type Ratio = '3:4' | '1:1' | '9:16';
export const RATIOS: Record<Ratio, { w: number; h: number; label: string }> = {
  '3:4': { w: 1080, h: 1440, label: '小红书 3:4' },
  '1:1': { w: 1080, h: 1080, label: '方图 1:1' },
  '9:16': { w: 1080, h: 1920, label: '竖屏 9:16' },
};

export interface PosterData {
  question: string;
  answer: string;
  points: string[];
  example: string | null;
  kind: string | null;
  number: number;
  total: number;
  title: string;
  time: string | null;
}

type Ctx = CanvasRenderingContext2D;
type Region = { x: number; y: number; w: number; h: number };

const SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", Georgia, serif';
const KAI = '"Kaiti SC", "STKaiti", "KaiTi", "BiauKai", ' + SERIF;
const MONO = '"SF Mono", "JetBrains Mono", Menlo, Consolas, ' + SANS;

export function posterData(card: Flashcard, number: number, total: number, title: string, source: Segment | null): PosterData {
  const clock = (ms: number) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  return {
    question: card.question.trim(), answer: card.answer.trim(), points: (card.points ?? []).slice(0, 4),
    example: card.example?.trim() || null, kind: card.kind ?? null, number, total, title: title.trim(),
    time: source ? clock(source.start_ms) : null,
  };
}

// ---------------------------------------------------------------- text helpers

function wrap(ctx: Ctx, value: string, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of value.replace(/\r/g, '').split('\n')) {
    let line = '';
    for (const char of paragraph) {
      if (line && ctx.measureText(line + char).width > width) {
        // Keep closing punctuation with the previous line.
        if (/[，。、；：！？）」』”’,.;:!?)]/.test(char)) { line += char; continue; }
        out.push(line); line = '';
      }
      line += char;
    }
    out.push(line);
  }
  return out;
}

function clampLines(ctx: Ctx, lines: string[], max: number, width: number): string[] {
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1];
  while (last && ctx.measureText(last + '…').width > width) last = last.slice(0, -1);
  kept[max - 1] = last + '…';
  return kept;
}

function spaced(ctx: Ctx, text: string, x: number, y: number, spacing: number, align: 'left' | 'right' | 'center' = 'left') {
  const chars = [...text];
  const total = chars.reduce((sum, c) => sum + ctx.measureText(c).width, 0) + spacing * (chars.length - 1);
  let cursor = align === 'left' ? x : align === 'right' ? x - total : x - total / 2;
  const saved = ctx.textAlign;
  ctx.textAlign = 'left';
  for (const c of chars) { ctx.fillText(c, cursor, y); cursor += ctx.measureText(c).width + spacing; }
  ctx.textAlign = saved;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function seeded(seed: number) {
  let value = (seed * 9301 + 49297) % 233280 || 1;
  return () => { value = (value * 9301 + 49297) % 233280; return value / 233280; };
}

function grain(ctx: Ctx, W: number, H: number, color: string, count: number, seed: number, max = 2.2) {
  const random = seeded(seed);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i += 1) {
    const size = random() * max + 0.4;
    ctx.fillRect(random() * W, random() * H, size, size);
  }
}

function truncate(ctx: Ctx, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let value = text;
  while (value && ctx.measureText(value + '…').width > width) value = value.slice(0, -1);
  return value + '…';
}

// ---------------------------------------------------------------- content flow

interface FlowStyle {
  qFont: (size: number) => string;
  bodyFont: (size: number) => string;
  labelFont?: (size: number) => string;
  q: string;
  body: string;
  point: string;
  example: string;
  label?: string;
  qSize?: number;
  bodySize?: number;
  qLead?: number;
  bodyLead?: number;
  align?: 'left' | 'center';
  qPrefix?: string;
  answerPrefix?: string;
  pointsLabel?: string;
  exampleLabel?: string;
  bullet: (ctx: Ctx, x: number, y: number, index: number, size: number) => number;
  afterQuestion?: (ctx: Ctx, lines: { text: string; x: number; y: number; width: number; size: number }[]) => void;
  beforeQuestion?: (ctx: Ctx, lines: { text: string; x: number; y: number; width: number; size: number }[]) => void;
  exampleBox?: (ctx: Ctx, x: number, y: number, w: number, h: number) => void;
}

/** Lay the question, answer, points and example into a region, shrinking type until it fits. */
function flow(ctx: Ctx, data: PosterData, region: Region, style: FlowStyle) {
  const qBase = style.qSize ?? 64;
  const bBase = style.bodySize ?? 36;
  const qLead = style.qLead ?? 1.34;
  const bLead = style.bodyLead ?? 1.58;
  let plan: ReturnType<typeof measure> | null = null;
  function measure(k: number, clampAnswer: number | null) {
    const qSize = Math.round(qBase * k);
    const bSize = Math.round(bBase * k);
    ctx.font = style.qFont(qSize);
    const qLines = wrap(ctx, (style.qPrefix ?? '') + data.question, region.w);
    ctx.font = style.bodyFont(bSize);
    const prefixW = style.answerPrefix ? ctx.measureText(style.answerPrefix).width : 0;
    let aLines = wrap(ctx, data.answer, region.w - prefixW);
    if (clampAnswer !== null) aLines = clampLines(ctx, aLines, clampAnswer, region.w - prefixW);
    const indent = bSize * 1.25;
    const pLines = data.points.map((point) => wrap(ctx, point, region.w - indent));
    const eLines = data.example ? wrap(ctx, data.example, region.w - bSize * 1.4) : [];
    const gap = bSize * 1.15;
    const labelH = bSize * 1.5;
    let height = qLines.length * qSize * qLead + gap * 1.1 + aLines.length * bSize * bLead;
    if (pLines.length) height += gap + (style.pointsLabel ? labelH : 0) + pLines.reduce((sum, lines) => sum + lines.length * bSize * bLead + bSize * 0.35, 0);
    if (eLines.length) height += gap + bSize * 1.2 + eLines.length * bSize * 0.92 * bLead + (style.exampleLabel ? labelH * 0.8 : 0);
    return { k, qSize, bSize, qLines, aLines, pLines, eLines, gap, indent, prefixW, labelH, height };
  }
  for (const k of [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58]) {
    plan = measure(k, null);
    if (plan.height <= region.h) break;
  }
  if (plan && plan.height > region.h) {
    for (let max = plan.aLines.length - 1; max >= 2 && plan.height > region.h; max -= 1) plan = measure(plan.k, max);
    if (plan.height > region.h && plan.pLines.length) plan = { ...plan, pLines: plan.pLines.slice(0, 2), eLines: [] };
  }
  if (!plan) return;
  const { qSize, bSize, qLines, aLines, pLines, eLines, gap, indent, prefixW, labelH } = plan;
  const center = style.align === 'center';
  let y = region.y + Math.max(0, (region.h - plan.height) * (center ? 0.5 : 0));
  ctx.textBaseline = 'top';
  ctx.textAlign = center ? 'center' : 'left';
  const x = center ? region.x + region.w / 2 : region.x;

  ctx.font = style.qFont(qSize);
  const placed = qLines.map((text, index) => ({ text, x, y: y + index * qSize * qLead, width: ctx.measureText(text).width, size: qSize }));
  style.beforeQuestion?.(ctx, placed);
  ctx.fillStyle = style.q;
  placed.forEach((line) => ctx.fillText(line.text, line.x, line.y));
  style.afterQuestion?.(ctx, placed);
  y += qLines.length * qSize * qLead + gap * 1.1;

  ctx.font = style.bodyFont(bSize);
  ctx.fillStyle = style.body;
  if (style.answerPrefix) { ctx.textAlign = 'left'; ctx.fillStyle = style.point; ctx.fillText(style.answerPrefix, region.x, y); ctx.fillStyle = style.body; }
  aLines.forEach((line, index) => ctx.fillText(line, center ? x : region.x + prefixW, y + index * bSize * bLead));
  y += aLines.length * bSize * bLead;

  if (pLines.length) {
    y += gap;
    ctx.textAlign = 'left';
    if (style.pointsLabel) {
      ctx.font = (style.labelFont ?? style.bodyFont)(Math.round(bSize * 0.72));
      ctx.fillStyle = style.label ?? style.point;
      spaced(ctx, style.pointsLabel, region.x, y, 4);
      y += labelH;
    }
    pLines.forEach((lines, index) => {
      const used = style.bullet(ctx, region.x, y, index, bSize);
      ctx.font = style.bodyFont(bSize);
      ctx.fillStyle = style.body;
      lines.forEach((line, row) => ctx.fillText(line, region.x + Math.max(indent, used), y + row * bSize * bLead));
      y += lines.length * bSize * bLead + bSize * 0.35;
    });
  }
  if (eLines.length) {
    y += gap;
    const eSize = Math.round(bSize * 0.92);
    const boxH = eLines.length * eSize * bLead + bSize * 1.2 + (style.exampleLabel ? labelH * 0.8 : 0);
    style.exampleBox?.(ctx, region.x, y, region.w, boxH);
    let ey = y + bSize * 0.6;
    ctx.textAlign = 'left';
    if (style.exampleLabel) {
      ctx.font = (style.labelFont ?? style.bodyFont)(Math.round(bSize * 0.68));
      ctx.fillStyle = style.label ?? style.point;
      ctx.fillText(style.exampleLabel, region.x + bSize * 0.7, ey);
      ey += labelH * 0.8;
    }
    ctx.font = style.bodyFont(eSize);
    ctx.fillStyle = style.example;
    eLines.forEach((line, index) => ctx.fillText(line, region.x + bSize * 0.7, ey + index * eSize * bLead));
  }
  ctx.textAlign = 'left';
}

const kindOf = (data: PosterData) => data.kind || '知识点';
const no = (data: PosterData) => String(data.number).padStart(2, '0');
const sourceLine = (data: PosterData) => (data.time ? '原片 ' + data.time + ' · ' : '') + '《' + data.title + '》';

// ---------------------------------------------------------------- themes

type Painter = (ctx: Ctx, W: number, H: number, d: PosterData) => void;

const journal: Painter = (ctx, W, H, d) => {
  ctx.fillStyle = '#f6eedd'; ctx.fillRect(0, 0, W, H);
  grain(ctx, W, H, 'rgba(120,90,40,0.06)', 2600, d.number);
  ctx.strokeStyle = 'rgba(176,148,104,0.22)'; ctx.lineWidth = 2;
  for (let y = 300; y < H - 170; y += 58) { ctx.beginPath(); ctx.moveTo(70, y); ctx.lineTo(W - 70, y); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(214,112,102,0.55)'; ctx.beginPath(); ctx.moveTo(124, 0); ctx.lineTo(124, H); ctx.stroke();
  ctx.save(); ctx.translate(W / 2, 70); ctx.rotate(-0.05);
  ctx.fillStyle = 'rgba(240,170,140,0.78)'; ctx.fillRect(-170, -34, 340, 68);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 7;
  for (let x = -180; x < 180; x += 26) { ctx.beginPath(); ctx.moveTo(x, -34); ctx.lineTo(x + 30, 34); ctx.stroke(); }
  ctx.restore();
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#b5543c'; ctx.font = '600 34px ' + KAI; ctx.fillText('· ' + kindOf(d) + ' ·', 160, 170);
  ctx.textAlign = 'right'; ctx.font = 'italic 600 46px ' + SERIF; ctx.fillStyle = 'rgba(43,38,32,0.75)'; ctx.fillText('No.' + no(d), W - 80, 160); ctx.textAlign = 'left';
  flow(ctx, d, { x: 160, y: 250, w: W - 250, h: H - 250 - 230 }, {
    qFont: (s) => '700 ' + s + 'px ' + KAI, bodyFont: (s) => s + 'px ' + SANS, labelFont: (s) => '600 ' + s + 'px ' + KAI,
    q: '#2b2620', body: '#4a4136', point: '#b5543c', example: '#6a5a44', label: '#b5543c',
    qSize: 66, bodySize: 36, pointsLabel: '划重点', exampleLabel: '✎ 举个例子',
    bullet: (c, x, y, _i, s) => { c.strokeStyle = '#b5543c'; c.lineWidth = 3; c.beginPath(); c.moveTo(x + 2, y + s * 0.55); c.lineTo(x + s * 0.3, y + s * 0.8); c.lineTo(x + s * 0.78, y + s * 0.18); c.stroke(); return s * 1.25; },
    beforeQuestion: (c, lines) => { c.fillStyle = 'rgba(255,214,102,0.55)'; lines.forEach((l) => c.fillRect(l.x - 6, l.y + l.size * 0.58, l.width + 12, l.size * 0.42)); },
    exampleBox: (c, x, y, w, h) => { c.save(); c.setLineDash([10, 8]); c.strokeStyle = 'rgba(181,84,60,0.5)'; c.lineWidth = 2.5; roundRect(c, x, y, w, h, 18); c.fillStyle = 'rgba(255,250,238,0.9)'; c.fill(); c.stroke(); c.restore(); },
  });
  ctx.save(); ctx.translate(W - 170, H - 150); ctx.rotate(-0.22);
  ctx.strokeStyle = 'rgba(196,52,40,0.82)'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(0, 0, 70, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 58, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(196,52,40,0.85)'; ctx.font = '800 30px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('ViNote', 0, -6);
  ctx.font = '600 16px ' + SANS; ctx.fillText('VIDEO NOTES', 0, 24); ctx.restore();
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = 'rgba(74,65,54,0.72)'; ctx.font = '28px ' + KAI;
  ctx.fillText(truncate(ctx, sourceLine(d), W - 420), 160, H - 140);
};

const magazine: Painter = (ctx, W, H, d) => {
  ctx.fillStyle = '#f3efe6'; ctx.fillRect(0, 0, W, H);
  grain(ctx, W, H, 'rgba(0,0,0,0.035)', 1800, d.number + 7);
  ctx.fillStyle = '#141414'; ctx.fillRect(0, 0, W, 92);
  ctx.textBaseline = 'middle'; ctx.fillStyle = '#f3efe6'; ctx.font = '700 26px ' + SANS; spaced(ctx, 'VINOTE  ·  KNOWLEDGE ISSUE', 72, 46, 6);
  ctx.textAlign = 'right'; ctx.font = '600 24px ' + SANS; ctx.fillText(d.number + ' / ' + d.total, W - 72, 46); ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#e5422b'; ctx.font = '900 240px ' + SERIF; ctx.textAlign = 'right'; ctx.fillText(no(d), W - 60, 330); ctx.textAlign = 'left';
  ctx.textBaseline = 'top'; ctx.fillStyle = '#e5422b'; ctx.font = '800 30px ' + SANS; spaced(ctx, kindOf(d).toUpperCase(), 72, 160, 8);
  ctx.fillStyle = '#141414'; ctx.fillRect(72, 214, 120, 8);
  flow(ctx, d, { x: 72, y: 380, w: W - 144, h: H - 380 - 190 }, {
    qFont: (s) => '900 ' + s + 'px ' + SERIF, bodyFont: (s) => s + 'px ' + SERIF, labelFont: (s) => '800 ' + s + 'px ' + SANS,
    q: '#141414', body: '#2c2a26', point: '#e5422b', example: '#3c3a35', label: '#e5422b',
    qSize: 76, bodySize: 37, qLead: 1.24, pointsLabel: 'KEY POINTS', exampleLabel: 'FOR EXAMPLE',
    bullet: (c, x, y, _i, s) => { c.fillStyle = '#e5422b'; c.fillRect(x, y + s * 0.62, s * 0.7, 5); return s * 1.2; },
    exampleBox: (c, x, y, _w, h) => { c.fillStyle = '#e5422b'; c.fillRect(x, y, 7, h); },
  });
  ctx.fillStyle = '#141414'; ctx.fillRect(72, H - 150, W - 144, 3);
  ctx.font = 'italic 28px ' + SERIF; ctx.fillStyle = '#3c3a35'; ctx.fillText(truncate(ctx, sourceLine(d), W - 360), 72, H - 118);
  ctx.textAlign = 'right'; ctx.font = '800 28px ' + SANS; ctx.fillStyle = '#141414'; ctx.fillText('ViNote', W - 72, H - 118); ctx.textAlign = 'left';
};

const aurora: Painter = (ctx, W, H, d) => {
  const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0d0f24'); bg.addColorStop(1, '#151233');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const blob = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  blob(W * 0.15, H * 0.12, 620, 'rgba(109,93,252,0.65)');
  blob(W * 0.95, H * 0.3, 560, 'rgba(34,211,238,0.45)');
  blob(W * 0.6, H * 0.95, 680, 'rgba(244,114,182,0.42)');
  grain(ctx, W, H, 'rgba(255,255,255,0.05)', 2200, d.number + 3, 1.6);
  const m = 64;
  roundRect(ctx, m, m + 40, W - m * 2, H - m * 2 - 120, 48);
  ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2; ctx.stroke();
  const shine = ctx.createLinearGradient(0, m, 0, m + 300); shine.addColorStop(0, 'rgba(255,255,255,0.12)'); shine.addColorStop(1, 'rgba(255,255,255,0)');
  roundRect(ctx, m + 2, m + 42, W - m * 2 - 4, 300, 46); ctx.fillStyle = shine; ctx.fill();
  ctx.textBaseline = 'top';
  ctx.font = '700 28px ' + SANS; const tag = kindOf(d); const tw = ctx.measureText(tag).width + 48;
  roundRect(ctx, m + 56, m + 100, tw, 52, 26); const pill = ctx.createLinearGradient(m + 56, 0, m + 56 + tw, 0); pill.addColorStop(0, '#8b7cff'); pill.addColorStop(1, '#22d3ee'); ctx.fillStyle = pill; ctx.fill();
  ctx.fillStyle = '#0d0f24'; ctx.fillText(tag, m + 80, m + 111);
  ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.font = '600 30px ' + MONO; ctx.fillText(no(d) + ' / ' + String(d.total).padStart(2, '0'), W - m - 56, m + 108); ctx.textAlign = 'left';
  flow(ctx, d, { x: m + 56, y: m + 200, w: W - m * 2 - 112, h: H - m * 2 - 120 - 260 }, {
    qFont: (s) => '800 ' + s + 'px ' + SANS, bodyFont: (s) => s + 'px ' + SANS,
    q: '#ffffff', body: 'rgba(235,236,255,0.86)', point: '#8be9ff', example: 'rgba(235,236,255,0.78)', label: '#8be9ff',
    qSize: 66, bodySize: 35,
    bullet: (c, x, y, _i, s) => { const g = c.createLinearGradient(x, y, x + s * 0.5, y + s); g.addColorStop(0, '#8b7cff'); g.addColorStop(1, '#22d3ee'); c.fillStyle = g; c.beginPath(); c.arc(x + s * 0.28, y + s * 0.62, s * 0.2, 0, Math.PI * 2); c.fill(); return s * 1.1; },
    exampleBox: (c, x, y, w, h) => { roundRect(c, x, y, w, h, 22); c.fillStyle = 'rgba(255,255,255,0.07)'; c.fill(); c.strokeStyle = 'rgba(139,233,255,0.3)'; c.lineWidth = 2; c.stroke(); },
    exampleLabel: '例子',
  });
  ctx.fillStyle = 'rgba(255,255,255,0.62)'; ctx.font = '26px ' + SANS; ctx.fillText(truncate(ctx, sourceLine(d), W - 380), m + 8, H - m - 46);
  ctx.textAlign = 'right'; ctx.fillStyle = '#ffffff'; ctx.font = '800 30px ' + SANS; ctx.fillText('ViNote', W - m - 8, H - m - 48); ctx.textAlign = 'left';
};

const terminal: Painter = (ctx, W, H, d) => {
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.018)'; for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
  const m = 56; const top = 84;
  roundRect(ctx, m, top, W - m * 2, H - top - 150, 26); ctx.fillStyle = '#121923'; ctx.fill(); ctx.strokeStyle = '#263241'; ctx.lineWidth = 2; ctx.stroke();
  ctx.save(); roundRect(ctx, m, top, W - m * 2, 76, 26); ctx.clip(); ctx.fillStyle = '#1a2330'; ctx.fillRect(m, top, W - m * 2, 76); ctx.restore();
  ['#ff5f57', '#febc2e', '#28c840'].forEach((color, i) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(m + 44 + i * 36, top + 38, 11, 0, Math.PI * 2); ctx.fill(); });
  ctx.textBaseline = 'middle'; ctx.fillStyle = '#7d8a9b'; ctx.font = '24px ' + MONO; ctx.textAlign = 'center'; ctx.fillText('~/vinote/cards/' + no(d) + '.md', W / 2, top + 39); ctx.textAlign = 'left';
  ctx.textBaseline = 'top'; ctx.font = '600 28px ' + MONO; ctx.fillStyle = '#7ee787'; ctx.fillText('$ vinote recall --type=' + kindOf(d), m + 44, top + 116);
  flow(ctx, d, { x: m + 44, y: top + 186, w: W - m * 2 - 88, h: H - top - 150 - 186 - 70 }, {
    qFont: (s) => '700 ' + s + 'px ' + SANS, bodyFont: (s) => s + 'px ' + SANS, labelFont: (s) => '600 ' + s + 'px ' + MONO,
    q: '#e6edf3', body: '#b6c2cf', point: '#7ee787', example: '#d2a8ff', label: '#58a6ff',
    qSize: 60, bodySize: 34, qPrefix: '# ', answerPrefix: '→ ', pointsLabel: '## checklist', exampleLabel: '// example',
    bullet: (c, x, y, _i, s) => { c.font = '600 ' + Math.round(s * 0.86) + 'px ' + MONO; c.fillStyle = '#7ee787'; c.fillText('[✓]', x, y + 2); return c.measureText('[✓] ').width; },
    exampleBox: (c, x, y, _w, h) => { c.fillStyle = '#d2a8ff'; c.fillRect(x, y, 4, h); },
  });
  ctx.font = '26px ' + MONO; ctx.fillStyle = '#7ee787'; ctx.fillText('●', m + 44, H - 210);
  ctx.fillStyle = '#7d8a9b'; ctx.fillText('exit 0 · ' + (d.time ? 'source @' + d.time : 'source linked'), m + 78, H - 210);
  ctx.fillStyle = '#7d8a9b'; ctx.font = '24px ' + SANS; ctx.fillText(truncate(ctx, '《' + d.title + '》', W - 360), m, H - 104);
  ctx.textAlign = 'right'; ctx.fillStyle = '#e6edf3'; ctx.font = '700 28px ' + MONO; ctx.fillText('ViNote_', W - m, H - 106); ctx.textAlign = 'left';
};

const ink: Painter = (ctx, W, H, d) => {
  ctx.fillStyle = '#f2ecdf'; ctx.fillRect(0, 0, W, H);
  grain(ctx, W, H, 'rgba(60,50,30,0.05)', 3200, d.number + 11, 2.6);
  const wash = (x: number, y: number, r: number, a: number) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(30,28,26,' + a + ')'); g.addColorStop(1, 'rgba(30,28,26,0)'); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); };
  wash(W + 40, -40, 520, 0.18); wash(-60, H + 60, 460, 0.14);
  const random = seeded(d.number + 5);
  ctx.save(); ctx.translate(W - 120, 120); ctx.lineCap = 'round';
  for (let i = 0; i < 26; i += 1) {
    ctx.strokeStyle = 'rgba(28,26,24,' + (0.05 + random() * 0.12) + ')'; ctx.lineWidth = 10 + random() * 22;
    const start = -0.4 + random() * 0.2; ctx.beginPath(); ctx.arc(random() * 6, random() * 6, 118 + random() * 10, start, start + Math.PI * (1.55 + random() * 0.25)); ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = '#b3261e'; ctx.fillRect(96, 120, 68, 68 * Math.max(2, [...kindOf(d)].length) + 20);
  ctx.fillStyle = '#f6efe3'; ctx.font = '700 46px ' + KAI; ctx.textBaseline = 'top';
  [...kindOf(d)].slice(0, 4).forEach((ch, i) => ctx.fillText(ch, 107, 132 + i * 66));
  ctx.fillStyle = 'rgba(29,26,22,0.5)'; ctx.font = '30px ' + KAI; ctx.fillText('第 ' + d.number + ' 则', 196, 128);
  flow(ctx, d, { x: 196, y: 270, w: W - 196 - 96, h: H - 270 - 230 }, {
    qFont: (s) => '700 ' + s + 'px ' + KAI, bodyFont: (s) => s + 'px ' + KAI, labelFont: (s) => '700 ' + s + 'px ' + KAI,
    q: '#1d1a16', body: '#3b352c', point: '#b3261e', example: '#4c453a', label: '#b3261e',
    qSize: 70, bodySize: 39, bodyLead: 1.62, pointsLabel: '要 义', exampleLabel: '譬 如',
    bullet: (c, x, y, _i, s) => { c.fillStyle = '#1d1a16'; c.beginPath(); c.ellipse(x + s * 0.3, y + s * 0.6, s * 0.16, s * 0.13, 0.5, 0, Math.PI * 2); c.fill(); return s * 1.1; },
    exampleBox: (c, x, y, w, h) => { c.strokeStyle = 'rgba(29,26,22,0.35)'; c.lineWidth = 1.5; c.strokeRect(x, y, w, h); c.strokeRect(x + 6, y + 6, w - 12, h - 12); },
  });
  ctx.fillStyle = '#b3261e'; roundRect(ctx, W - 200, H - 200, 104, 104, 10); ctx.fill();
  ctx.fillStyle = '#f6efe3'; ctx.font = '700 38px ' + KAI; ctx.textAlign = 'center'; ctx.fillText('视频', W - 148, H - 192); ctx.fillText('手记', W - 148, H - 146); ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(29,26,22,0.62)'; ctx.font = '28px ' + KAI; ctx.fillText(truncate(ctx, sourceLine(d), W - 420), 196, H - 150);
};

const pop: Painter = (ctx, W, H, d) => {
  ctx.fillStyle = '#ffe45c'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(17,17,17,0.12)';
  for (let y = 20; y < H; y += 34) for (let x = (y / 34) % 2 ? 20 : 37; x < W; x += 34) { ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill(); }
  ctx.save(); ctx.translate(W - 170, 210); ctx.rotate(0.2); ctx.fillStyle = '#ff5fa2'; ctx.beginPath();
  for (let i = 0; i < 24; i += 1) { const r = i % 2 ? 92 : 128; const a = (Math.PI * 2 * i) / 24; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  ctx.closePath(); ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = '#111'; ctx.stroke();
  ctx.fillStyle = '#111'; ctx.font = '900 54px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('#' + no(d), 0, 0); ctx.restore();
  const m = 64; const top = 270;
  roundRect(ctx, m + 16, top + 16, W - m * 2, H - top - 200, 30); ctx.fillStyle = '#111'; ctx.fill();
  roundRect(ctx, m, top, W - m * 2, H - top - 200, 30); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = '#111'; ctx.stroke();
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = '900 34px ' + SANS; const tag = kindOf(d) + '！'; const tw = ctx.measureText(tag).width + 50;
  ctx.save(); ctx.translate(m + 30, 150); ctx.rotate(-0.04);
  roundRect(ctx, 6, 6, tw, 70, 14); ctx.fillStyle = '#111'; ctx.fill();
  roundRect(ctx, 0, 0, tw, 70, 14); ctx.fillStyle = '#4d7cff'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = '#111'; ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.fillText(tag, 25, 16); ctx.restore();
  flow(ctx, d, { x: m + 48, y: top + 52, w: W - m * 2 - 96, h: H - top - 200 - 104 }, {
    qFont: (s) => '900 ' + s + 'px ' + SANS, bodyFont: (s) => '500 ' + s + 'px ' + SANS,
    q: '#111111', body: '#262626', point: '#ff5fa2', example: '#262626',
    qSize: 66, bodySize: 35,
    bullet: (c, x, y, i, s) => { c.fillStyle = ['#ff5fa2', '#4d7cff', '#2ec27e', '#ff9f1c'][i % 4]; c.strokeStyle = '#111'; c.lineWidth = 3; roundRect(c, x, y + s * 0.18, s * 0.82, s * 0.82, 8); c.fill(); c.stroke(); c.fillStyle = '#fff'; c.font = '900 ' + Math.round(s * 0.56) + 'px ' + SANS; c.textAlign = 'center'; c.fillText(String(i + 1), x + s * 0.41, y + s * 0.3); c.textAlign = 'left'; return s * 1.22; },
    beforeQuestion: (c, lines) => { const last = lines[lines.length - 1]; if (!last) return; c.fillStyle = '#ffe45c'; c.fillRect(last.x - 4, last.y + last.size * 0.66, last.width + 8, last.size * 0.34); },
    exampleBox: (c, x, y, w, h) => { roundRect(c, x, y, w, h, 18); c.fillStyle = '#e9f0ff'; c.fill(); c.lineWidth = 3; c.strokeStyle = '#111'; c.stroke(); },
    exampleLabel: '比如说',
  });
  ctx.fillStyle = '#111'; ctx.font = '700 28px ' + SANS; ctx.fillText(truncate(ctx, sourceLine(d), W - 340), m, H - 132);
  ctx.textAlign = 'right'; ctx.font = '900 34px ' + SANS; ctx.fillText('ViNote', W - m, H - 134); ctx.textAlign = 'left';
};

const blueprint: Painter = (ctx, W, H, d) => {
  ctx.fillStyle = '#0f3a6b'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 30) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 30) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1.5;
  for (let x = 0; x < W; x += 150) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 150) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const m = 60; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3; ctx.strokeRect(m, m, W - m * 2, H - m * 2);
  [[m, m], [W - m, m], [m, H - m], [W - m, H - m]].forEach(([x, y]) => { ctx.beginPath(); ctx.moveTo(x - 22, y); ctx.lineTo(x + 22, y); ctx.moveTo(x, y - 22); ctx.lineTo(x, y + 22); ctx.stroke(); });
  ctx.save(); ctx.translate(W - 200, 230); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 92, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, 56, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-120, 0); ctx.lineTo(120, 0); ctx.moveTo(0, -120); ctx.lineTo(0, 120); ctx.stroke(); ctx.restore();
  ctx.textBaseline = 'top'; ctx.fillStyle = '#9fd3ff'; ctx.font = '600 26px ' + MONO; spaced(ctx, 'FIG. ' + no(d) + '  —  ' + kindOf(d), m + 50, m + 56, 3);
  flow(ctx, d, { x: m + 50, y: m + 140, w: W - m * 2 - 100, h: H - m * 2 - 140 - 190 }, {
    qFont: (s) => '700 ' + s + 'px ' + SANS, bodyFont: (s) => s + 'px ' + SANS, labelFont: (s) => '600 ' + s + 'px ' + MONO,
    q: '#ffffff', body: 'rgba(225,240,255,0.9)', point: '#9fd3ff', example: 'rgba(225,240,255,0.85)', label: '#9fd3ff',
    qSize: 64, bodySize: 35, pointsLabel: 'SPEC', exampleLabel: 'CASE',
    bullet: (c, x, y, i, s) => { c.font = '600 ' + Math.round(s * 0.7) + 'px ' + MONO; c.fillStyle = '#9fd3ff'; c.fillText(String(i + 1).padStart(2, '0'), x, y + s * 0.18); return s * 1.45; },
    afterQuestion: (c, lines) => { const last = lines[lines.length - 1]; if (!last) return; c.strokeStyle = '#9fd3ff'; c.lineWidth = 2; c.setLineDash([8, 6]); c.beginPath(); c.moveTo(last.x, last.y + last.size * 1.28); c.lineTo(last.x + Math.max(220, last.width), last.y + last.size * 1.28); c.stroke(); c.setLineDash([]); },
    exampleBox: (c, x, y, w, h) => { c.setLineDash([6, 6]); c.strokeStyle = 'rgba(159,211,255,0.6)'; c.lineWidth = 2; c.strokeRect(x, y, w, h); c.setLineDash([]); },
  });
  const bx = W - m - 420; const by = H - m - 130;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2; ctx.strokeRect(bx, by, 420, 130);
  ctx.beginPath(); ctx.moveTo(bx, by + 56); ctx.lineTo(bx + 420, by + 56); ctx.moveTo(bx + 200, by); ctx.lineTo(bx + 200, by + 56); ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.font = '700 26px ' + MONO; ctx.fillText('ViNote', bx + 18, by + 16);
  ctx.fillStyle = '#9fd3ff'; ctx.font = '22px ' + MONO; ctx.fillText(d.time ? 'T+' + d.time : 'SHEET ' + no(d), bx + 218, by + 18);
  ctx.fillStyle = 'rgba(225,240,255,0.85)'; ctx.font = '22px ' + SANS; ctx.fillText(truncate(ctx, d.title, 384), bx + 18, by + 78);
};

const mono: Painter = (ctx, W, H, d) => {
  ctx.fillStyle = '#fafaf7'; ctx.fillRect(0, 0, W, H);
  const m = 96;
  ctx.textBaseline = 'top'; ctx.fillStyle = '#9a9a94'; ctx.font = '500 26px ' + SANS; spaced(ctx, kindOf(d), m, m, 10);
  ctx.textAlign = 'right'; spaced(ctx, no(d) + ' / ' + String(d.total).padStart(2, '0'), W - m, m, 4, 'right'); ctx.textAlign = 'left';
  ctx.fillStyle = '#111'; ctx.fillRect(m, m + 70, 56, 4);
  flow(ctx, d, { x: m, y: m + 150, w: W - m * 2, h: H - m * 2 - 150 - 110 }, {
    qFont: (s) => '600 ' + s + 'px ' + SANS, bodyFont: (s) => '400 ' + s + 'px ' + SANS,
    q: '#111111', body: '#55554f', point: '#111111', example: '#77776f',
    qSize: 72, bodySize: 36, qLead: 1.28, bodyLead: 1.7,
    bullet: (c, x, y, _i, s) => { c.fillStyle = '#111'; c.fillRect(x, y + s * 0.66, s * 0.5, 2); return s * 1.1; },
    exampleBox: (c, x, y, _w, h) => { c.fillStyle = '#e5e5e0'; c.fillRect(x, y, 2, h); },
  });
  ctx.fillStyle = '#9a9a94'; ctx.font = '24px ' + SANS; ctx.fillText(truncate(ctx, sourceLine(d), W - m * 2 - 160), m, H - m - 30);
  ctx.textAlign = 'right'; ctx.fillStyle = '#111'; ctx.font = '700 26px ' + SANS; ctx.fillText('ViNote', W - m, H - m - 32); ctx.textAlign = 'left';
};

export const THEMES = {
  journal: { name: '手帐便签', hint: '横线纸 · 胶带 · 印章', swatch: ['#f6eedd', '#b5543c', '#ffd666'], paint: journal },
  magazine: { name: '杂志封面', hint: '大号码 · 衬线标题', swatch: ['#f3efe6', '#141414', '#e5422b'], paint: magazine },
  aurora: { name: '极光玻璃', hint: '渐变光晕 · 毛玻璃', swatch: ['#151233', '#8b7cff', '#22d3ee'], paint: aurora },
  terminal: { name: '极客终端', hint: '代码窗口 · checklist', swatch: ['#0b0f14', '#7ee787', '#d2a8ff'], paint: terminal },
  ink: { name: '东方水墨', hint: '宣纸 · 墨圈 · 朱印', swatch: ['#f2ecdf', '#1d1a16', '#b3261e'], paint: ink },
  pop: { name: '波普贴纸', hint: '网点 · 粗描边 · 爆炸贴', swatch: ['#ffe45c', '#111111', '#ff5fa2'], paint: pop },
  blueprint: { name: '工程蓝图', hint: '网格 · 图框 · 标注', swatch: ['#0f3a6b', '#ffffff', '#9fd3ff'], paint: blueprint },
  mono: { name: '极简留白', hint: '大字 · 大留白', swatch: ['#fafaf7', '#111111', '#9a9a94'], paint: mono },
} as const;
export type PosterTheme = keyof typeof THEMES;

export function paintPoster(canvas: HTMLCanvasElement, data: PosterData, theme: PosterTheme, ratio: Ratio) {
  const { w, h } = RATIOS[ratio];
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器无法生成图片');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.setLineDash([]);
  THEMES[theme].paint(ctx, w, h, data);
}

