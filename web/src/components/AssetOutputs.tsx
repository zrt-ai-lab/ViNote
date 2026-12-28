import clsx from 'clsx';
import {
  Braces, Captions, Check, CheckCircle2, CircleAlert, Clapperboard, Copy, Download, FileText, Layers3, Loader2, Network,
  NotebookPen, RefreshCw, ScrollText, Sparkles, Square, Table2, Timer,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AssetDetail, MindmapCitation, MindmapDocument, MindmapNode, Segment } from '../api/v2';
import { streamPost } from '../api/client';
import { Button } from '../ui/Button';
import { spring } from '../ui/motion';
import { formatClock } from '../ui/time';
import { originalAt, seekTo } from './AssetPlayer.model';
import MindmapCanvas from './MindmapCanvas';
import { toast } from './toastStore';

export interface TranscriptRow {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  language: string | null;
  confidence: number | null;
}


function finiteInteger(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.floor(value) : fallback;
}

function transcriptText(segment: Segment): string {
  const edited = typeof segment.edited_text === 'string' ? segment.edited_text.trim() : '';
  const original = typeof segment.text === 'string' ? segment.text : '';
  return (edited || original).replace(/\r\n?/g, '\n').trim();
}

function buildTranscriptRows(segments: Segment[]): TranscriptRow[] {
  return segments
    .map((segment) => {
      const startMs = Math.max(0, finiteInteger(segment.start_ms, 0));
      const endMs = Math.max(startMs + 1, finiteInteger(segment.end_ms, startMs + 1));
      const text = transcriptText(segment);
      if (!text) return null;
      return {
        id: segment.id,
        startMs,
        endMs,
        text,
        speaker: segment.speaker || null,
        language: segment.language || null,
        confidence: typeof segment.confidence === 'number' && Number.isFinite(segment.confidence) ? segment.confidence : null,
      } satisfies TranscriptRow;
    })
    .filter((row): row is TranscriptRow => row !== null)
    .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs || left.id.localeCompare(right.id));
}

function formatTimestamp(milliseconds: number, separator = ','): string {
  const value = Math.max(0, finiteInteger(milliseconds, 0));
  const hours = Math.floor(value / 3600000);
  const minutes = Math.floor(value / 60000) % 60;
  const seconds = Math.floor(value / 1000) % 60;
  const fraction = value % 1000;
  return [String(hours).padStart(2, '0'), String(minutes).padStart(2, '0'), String(seconds).padStart(2, '0')].join(':') + separator + String(fraction).padStart(3, '0');
}


function safeSourceUri(asset: AssetDetail): string | null {
  if (asset.source_type !== 'url' || !asset.source_uri) return null;
  try {
    const url = new URL(asset.source_uri);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function exportAssetMetadata(asset: AssetDetail): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    id: asset.id,
    title: asset.title,
    source_type: asset.source_type,
    platform: asset.platform,
    platform_video_id: asset.platform_video_id,
    duration_ms: asset.duration_ms,
    created_at: asset.created_at,
  };
  const sourceUri = safeSourceUri(asset);
  if (sourceUri) metadata.source_uri = sourceUri;
  return metadata;
}

function buildJsonExport(asset: AssetDetail, rows = buildTranscriptRows(asset.segments)): string {
  return JSON.stringify({
    schema_version: 1,
    asset: exportAssetMetadata(asset),
    segments: rows.map((row) => ({
      id: row.id,
      start_ms: row.startMs,
      end_ms: row.endMs,
      text: row.text,
      speaker: row.speaker,
      language: row.language,
      confidence: row.confidence,
    })),
  }, null, 2) + '\n';
}

function oneLine(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapeMarkdownInline(value: string): string {
  let escaped = oneLine(value);
  for (const token of ['\\', '*', '_', '[', ']', '#', '>', '~', String.fromCharCode(96)]) {
    escaped = escaped.replaceAll(token, '\\' + token);
  }
  return escaped;
}

function buildMarkdownExport(asset: AssetDetail, rows = buildTranscriptRows(asset.segments)): string {
  const lines = ['# ' + escapeMarkdownInline(asset.title), '', '- Asset ID: ' + escapeMarkdownInline(asset.id), '- Source type: ' + asset.source_type];
  const sourceUri = safeSourceUri(asset);
  if (sourceUri) lines.push('- Source: ' + sourceUri);
  lines.push('', '## Transcript', '');
  if (!rows.length) lines.push('_No transcript segments are available._');
  else {
    for (const row of rows) {
      const speaker = row.speaker ? ' **' + escapeMarkdownInline(row.speaker) + ':**' : '';
      lines.push('- [' + formatTimestamp(row.startMs) + ' – ' + formatTimestamp(row.endMs) + ']' + speaker + ' ' + escapeMarkdownInline(row.text));
    }
  }
  return lines.join('\n') + '\n';
}

function buildSrtExport(rows: TranscriptRow[]): string {
  return rows.map((row, index) => [String(index + 1), formatTimestamp(row.startMs) + ' --> ' + formatTimestamp(row.endMs), row.text, ''].join('\n')).join('\n');
}

function buildVttExport(rows: TranscriptRow[]): string {
  const cues = rows.map((row) => formatTimestamp(row.startMs, '.') + ' --> ' + formatTimestamp(row.endMs, '.') + '\n' + row.text).join('\n\n');
  return 'WEBVTT\n\n' + cues + (cues ? '\n' : '');
}


function safeFilePart(value: string, fallback: string): string {
  const cleaned = value
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

function downloadText(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType + ';charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

type ExportFormat = 'note' | 'markdown' | 'srt' | 'vtt' | 'json' | 'outline' | 'csv';

interface ExportOption {
  format: ExportFormat;
  label: string;
  description: string;
  extension: string;
  mimeType: string;
  icon: typeof FileText;
  needs: 'segments' | 'mindmap' | 'cards';
}

const EXPORTS: ExportOption[] = [
  { format: 'note', label: '完整笔记', description: 'AI 总结、知识结构、卡片与原文合成一份 Markdown', extension: 'md', mimeType: 'text/markdown', icon: NotebookPen, needs: 'segments' },
  { format: 'markdown', label: '时间轴原文', description: '每句话带起止时间的 Markdown', extension: 'md', mimeType: 'text/markdown', icon: ScrollText, needs: 'segments' },
  { format: 'srt', label: 'SRT 字幕', description: '剪辑软件与播放器通用', extension: 'srt', mimeType: 'application/x-subrip', icon: Captions, needs: 'segments' },
  { format: 'vtt', label: 'VTT 字幕', description: '网页播放器使用的字幕格式', extension: 'vtt', mimeType: 'text/vtt', icon: Captions, needs: 'segments' },
  { format: 'json', label: 'JSON 数据', description: '含稳定时间字段的结构化原文', extension: 'json', mimeType: 'application/json', icon: Braces, needs: 'segments' },
  { format: 'outline', label: '导图大纲', description: '思维导图的层级大纲，可导入 XMind / 幕布', extension: 'md', mimeType: 'text/markdown', icon: Network, needs: 'mindmap' },
  { format: 'csv', label: '卡片表格', description: '问题、答案与原文时间，可导入 Anki', extension: 'csv', mimeType: 'text/csv', icon: Table2, needs: 'cards' },
];

const MINDMAP_STAGES: { key: string; label: string; hint: string }[] = [
  { key: 'preparing', label: '整理原文', hint: '按时间窗口压缩转录片段' },
  { key: 'generating', label: '模型提炼', hint: '提炼主题、分支与知识点' },
  { key: 'validating', label: '校验结构', hint: '核对每个节点引用的真实字幕' },
  { key: 'saving', label: '保存导图', hint: '写入本地知识库' },
];
const STAGE_KEYS = ['preparing', 'generating', 'validating', 'retrying', 'saving'];
const MINDMAP_TIMEOUT_MS = 210000;



const TICK = String.fromCharCode(96);

function outlineLines(root: MindmapNode): string[] {
  const lines: string[] = [];
  const walk = (node: MindmapNode, depth: number) => {
    const cite = node.citations[0] ? ' ' + TICK + formatClock(node.citations[0].start_ms) + TICK : '';
    lines.push('  '.repeat(depth) + '- ' + escapeMarkdownInline(node.title) + cite);
    if (node.summary) lines.push('  '.repeat(depth + 1) + '- ' + escapeMarkdownInline(node.summary));
    node.children.forEach((child) => walk(child, depth + 1));
  };
  root.children.forEach((child) => walk(child, 0));
  return lines;
}

function buildOutlineExport(asset: AssetDetail, document: MindmapDocument | null): string {
  if (!document) return '';
  const lines = ['# ' + escapeMarkdownInline(document.title || asset.title), ''];
  if (document.summary) lines.push('> ' + oneLine(document.summary), '');
  lines.push(...outlineLines(document.root));
  return lines.join('\n') + '\n';
}

function csvCell(value: string): string {
  return '"' + value.replace(/"/g, '""') + '"';
}

function buildCardsCsv(asset: AssetDetail): string {
  const sources = new Map(asset.segments.map((segment) => [segment.id, segment]));
  const rows = ['question,answer,source_time,review_state'];
  for (const card of asset.flashcards) {
    const source = card.segment_id ? sources.get(card.segment_id) : undefined;
    rows.push([csvCell(card.question), csvCell(card.answer), csvCell(source ? formatClock(source.start_ms) : ''), csvCell(card.review_state)].join(','));
  }
  return '\ufeff' + rows.join('\r\n') + '\r\n';
}

function buildNoteExport(asset: AssetDetail, document: MindmapDocument | null, rows: TranscriptRow[]): string {
  const lines = ['# ' + escapeMarkdownInline(asset.title), ''];
  const sourceUri = safeSourceUri(asset);
  if (sourceUri) lines.push('- 来源：' + sourceUri);
  const end = rows.length ? rows[rows.length - 1].endMs : 0;
  if (end) lines.push('- 时长：' + formatClock(end));
  lines.push('- 原文：' + rows.length + ' 句 · 卡片：' + asset.flashcards.length + ' 张', '- 由 ViNote 生成 · Video to Everything', '');
  if (asset.summary) lines.push('## AI 总结', '', asset.summary.replace(/^##\s/gm, '### '), '');
  else if (document?.summary) lines.push('## 概要', '', oneLine(document.summary), '');
  if (document) lines.push('## 知识结构', '', ...outlineLines(document.root), '');
  if (asset.flashcards.length) {
    lines.push('## 知识卡片', '');
    asset.flashcards.forEach((card, index) => {
      lines.push('**Q' + (index + 1) + '. ' + escapeMarkdownInline(card.question) + '**', '', oneLine(card.answer), '');
    });
  }
  lines.push('## 时间轴原文', '');
  if (!rows.length) lines.push('_暂无转录原文_');
  rows.forEach((row) => lines.push('- ' + TICK + formatClock(row.startMs) + TICK + ' ' + escapeMarkdownInline(row.text)));
  return lines.join('\n') + '\n';
}

function buildExport(format: ExportFormat, asset: AssetDetail, document: MindmapDocument | null, rows: TranscriptRow[]): string {
  switch (format) {
    case 'note': return buildNoteExport(asset, document, rows);
    case 'markdown': return buildMarkdownExport(asset, rows);
    case 'srt': return buildSrtExport(rows);
    case 'vtt': return buildVttExport(rows);
    case 'json': return buildJsonExport(asset, rows);
    case 'outline': return buildOutlineExport(asset, document);
    case 'csv': return buildCardsCsv(asset);
    default: return '';
  }
}


const FILE_SUFFIX: Record<ExportFormat, string> = { note: '笔记', markdown: '原文', srt: '字幕', vtt: '字幕', json: '数据', outline: '导图大纲', csv: '卡片' };

function exportFilename(asset: AssetDetail, option: ExportOption): string {
  return safeFilePart(asset.title, 'vinote').slice(0, 60) + '-' + FILE_SUFFIX[option.format] + '.' + option.extension;
}

function isAvailable(option: ExportOption, segments: number, hasMindmap: boolean, cards: number): boolean {
  if (option.needs === 'segments') return segments > 0;
  if (option.needs === 'mindmap') return hasMindmap;
  return cards > 0;
}

function MapStepper({ stage, elapsed }: { stage: string; elapsed: number }) {
  const retrying = stage === 'retrying';
  const current = retrying ? 1 : Math.max(0, MINDMAP_STAGES.findIndex((item) => item.key === stage));
  const seconds = Math.floor(elapsed / 1000);
  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
      transition={spring.soft} className="overflow-hidden"
    >
      <div className="mt-5 rounded-[18px] bg-paper/70 p-4 ring-1 ring-line-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="flex items-center gap-2 text-[13px] font-semibold text-ink">
            <Loader2 size={14} className="animate-spin text-map" />
            {retrying ? '模型输出没通过校验，正在重新生成' : MINDMAP_STAGES[current].label + '中'}
            <span className="font-normal text-ink-3">· 已用时 {seconds} 秒</span>
          </p>
          <span className="flex items-center gap-1 text-[11px] text-ink-4"><Timer size={11} />通常 20–60 秒，长视频会更久</span>
        </div>
        <ol className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {MINDMAP_STAGES.map((item, index) => {
            const state = index < current ? 'done' : index === current ? 'active' : 'todo';
            return (
              <li key={item.key} className="relative flex items-start gap-2.5">
                <span className={clsx(
                  'relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold transition-colors duration-300',
                  state === 'done' && 'bg-map text-white',
                  state === 'active' && 'bg-card text-map ring-2 ring-map',
                  state === 'todo' && 'bg-paper-2 text-ink-4',
                )}>
                  {state === 'done' ? <Check size={13} strokeWidth={3} /> : index + 1}
                  {state === 'active' && <span className="absolute inset-0 rounded-full ring-2 ring-map" style={{ animation: 'ping-soft 1.8s ease-out infinite' }} />}
                </span>
                <span className="min-w-0">
                  <span className={clsx('block text-[12.5px] font-semibold', state === 'todo' ? 'text-ink-3' : 'text-ink')}>{item.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-ink-4">{item.hint}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <div className="relative mt-4 h-1.5 overflow-hidden rounded-full bg-paper-2">
          <motion.div
            className="absolute inset-y-0 left-0 rounded-full"
            style={{ background: 'linear-gradient(90deg, #3c8dd8, #1f9e8a, #7467e6)' }}
            animate={{ width: Math.min(96, ((current + 0.55) / MINDMAP_STAGES.length) * 100) + '%' }}
            transition={spring.gentle}
          />
          <span className="absolute inset-0 animate-shimmer bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.6),transparent)] bg-[length:40%_100%] bg-no-repeat" />
        </div>
      </div>
    </motion.div>
  );
}

export interface AssetMapProps {
  asset: AssetDetail;
  onGenerated?: () => void;
}

export function AssetMap({ asset, onGenerated }: AssetMapProps) {
  const rows = useMemo(() => buildTranscriptRows(asset.segments), [asset.segments]);
  const [document, setDocument] = useState<MindmapDocument | null>(asset.mindmap || null);
  const [version, setVersion] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const requestId = useRef(0);
  const startedAt = useRef(0);

  useEffect(() => () => {
    requestId.current += 1;
    controller.current?.abort();
  }, []);

  useEffect(() => {
    if (!generating) return undefined;
    const timer = window.setInterval(() => setElapsed(Date.now() - startedAt.current), 250);
    return () => window.clearInterval(timer);
  }, [generating]);

  const cancel = useCallback(() => {
    requestId.current += 1;
    controller.current?.abort();
    controller.current = null;
    setGenerating(false);
    setStage('');
    setError('已取消本次生成。');
  }, []);

  const create = () => {
    if (generating) return;
    const currentRequest = ++requestId.current;
    startedAt.current = Date.now();
    setElapsed(0); setGenerating(true); setError(''); setStage('preparing');
    const isCurrent = () => requestId.current === currentRequest;
    const timeout = window.setTimeout(() => {
      if (!isCurrent()) return;
      requestId.current += 1;
      controller.current?.abort();
      controller.current = null;
      setGenerating(false);
      setStage('');
      setError('生成超过 ' + Math.round(MINDMAP_TIMEOUT_MS / 1000) + ' 秒，已停止本次请求，可以重新生成。');
    }, MINDMAP_TIMEOUT_MS);
    controller.current = streamPost(
      '/api/v2/assets/' + encodeURIComponent(asset.id) + '/mindmap/generate/stream',
      { asset_id: asset.id },
      (raw) => {
        if (!isCurrent() || !raw || typeof raw !== 'object') return;
        const event = raw as { type?: string; stage?: string; document?: MindmapDocument; content?: string };
        if (event.type === 'stage' && STAGE_KEYS.includes(event.stage ?? '')) {
          setStage(event.stage ?? '');
        } else if (event.type === 'done' && event.document) {
          setDocument(event.document);
          setVersion((value) => value + 1);
          setStage('');
          toast('思维导图已生成', 'success');
          onGenerated?.();
        } else if (event.type === 'error') {
          setError(event.content || '生成思维导图失败');
          setStage('');
        }
      },
      () => {
        if (!isCurrent()) return;
        window.clearTimeout(timeout);
        controller.current = null;
        setGenerating(false);
        setStage('');
      },
      (err) => {
        if (!isCurrent()) return;
        window.clearTimeout(timeout);
        controller.current = null;
        setGenerating(false);
        setStage('');
        setError(err.message || '生成思维导图失败');
      },
    );
  };

  const onCitation = (citation: MindmapCitation) => seekTo(citation.start_ms);
  const outline = () => {
    const option = EXPORTS.find((item) => item.format === 'outline');
    if (!option || !document) return;
    downloadText(buildOutlineExport(asset, document), exportFilename(asset, option), option.mimeType);
    toast('已下载导图大纲', 'success');
  };

  return (
    <section className="hue-map space-y-4" aria-labelledby="asset-map-heading">
      <div className="relative overflow-hidden rounded-[22px] bg-card p-5 shadow-card ring-1 ring-line sm:p-6">
        <div className="pointer-events-none absolute -right-12 -top-20 h-56 w-56 rounded-full bg-[radial-gradient(circle,rgb(31_158_138/0.12),transparent_65%)]" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="asset-map-heading" className="title-font flex items-center gap-2 text-[20px] font-semibold text-ink"><Network size={19} className="text-map" />思维导图</h2>
            <p className="mt-1 text-[12.5px] text-ink-3">按板块 → 知识点 → 落地步骤三层展开，每个节点都能点 ▶ 小窗回看原片。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {document && !generating && <Button variant="secondary" icon={Download} onClick={outline}>导出大纲</Button>}
            {generating
              ? <Button variant="secondary" icon={Square} onClick={cancel}>取消</Button>
              : <Button variant="hue" className="hue-map" icon={document ? RefreshCw : Sparkles} disabled={!rows.length} onClick={create}>{document ? '重新生成' : '生成导图'}</Button>}
          </div>
        </div>
        {document?.summary && !generating && <p className="relative mt-4 rounded-[14px] bg-paper/70 px-4 py-3 text-[13px] leading-6 text-ink-2">{document.summary}</p>}
        <AnimatePresence>{generating && <MapStepper stage={stage} elapsed={elapsed} />}</AnimatePresence>
        {error && (
          <p role="alert" className="relative mt-4 flex flex-wrap items-center gap-2 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_9%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">
            <CircleAlert size={14} />{error}
            {!generating && rows.length > 0 && <button type="button" onClick={create} className="ml-auto font-semibold underline-offset-2 hover:underline">重新生成</button>}
          </p>
        )}
        {asset.pipeline_failures?.mindmap && !generating && !error && (
          <p role="alert" className="relative mt-4 flex flex-wrap items-center gap-2 rounded-[12px] bg-[color-mix(in_oklab,var(--color-danger)_9%,var(--color-card))] px-3 py-2 text-[12.5px] text-danger">
            <CircleAlert size={14} className="shrink-0" />转录后自动生成失败：{asset.pipeline_failures.mindmap}
            {rows.length > 0 && <button type="button" onClick={create} className="ml-auto font-semibold underline-offset-2 hover:underline">重新生成</button>}
          </p>
        )}
      </div>

      {!rows.length ? (
        <div className="rounded-[22px] border border-dashed border-line bg-card/50 px-6 py-14 text-center text-[13px] text-ink-3">转录完成后就能生成思维导图。</div>
      ) : document ? (
        <div className={clsx('transition-opacity duration-300', generating && 'pointer-events-none opacity-50')}>
          <MindmapCanvas key={version} document={document} onCitation={onCitation} originalAt={(ms) => originalAt(asset.source_type === 'url' ? asset.source_uri : null, ms)} />
        </div>
      ) : !generating ? (
        <button type="button" onClick={create} className="group flex w-full flex-col items-center justify-center gap-4 rounded-[22px] border border-dashed border-line bg-card/50 px-6 py-16 text-center transition hover:border-map/50 hover:bg-card">
          <span className="relative flex h-20 w-20 items-center justify-center">
            <span className="absolute inset-0 rounded-[26px] hue-soft animate-breathe" />
            <span className="hue-tile relative h-12 w-12 rounded-[16px] transition-transform duration-500 [transition-timing-function:var(--ease-bounce)] group-hover:scale-110 group-hover:-rotate-6"><Network size={22} /></span>
          </span>
          <span className="text-[15px] font-semibold text-ink">把整条视频提炼成一棵知识树</span>
          <span className="max-w-md text-[12.5px] leading-6 text-ink-3">模型会归纳主题、分支与关键知识点，并为每个节点绑定原文时间点。点这里开始生成。</span>
        </button>
      ) : null}
    </section>
  );
}


export interface AssetExportProps {
  asset: AssetDetail;
}

export function AssetExport({ asset }: AssetExportProps) {
  const rows = useMemo(() => buildTranscriptRows(asset.segments), [asset.segments]);
  const document = asset.mindmap ?? null;
  const [format, setFormat] = useState<ExportFormat>('note');
  const [done, setDone] = useState<Set<ExportFormat>>(() => new Set());
  const [copied, setCopied] = useState(false);
  const available = (option: ExportOption) => isAvailable(option, rows.length, Boolean(document), asset.flashcards.length);
  const active = EXPORTS.find((item) => item.format === format) ?? EXPORTS[0];
  const preview = useMemo(
    () => (isAvailable(active, rows.length, Boolean(document), asset.flashcards.length) ? buildExport(active.format, asset, document, rows) : ''),
    [active, asset, document, rows],
  );
  const previewText = preview.length > 6000 ? preview.slice(0, 6000) + '\n…' : preview;

  const download = (option: ExportOption) => {
    if (!available(option)) return;
    downloadText(buildExport(option.format, asset, document, rows), exportFilename(asset, option), option.mimeType);
    setDone((previous) => new Set(previous).add(option.format));
    toast('已下载 ' + option.label, 'success');
  };
  // Downloaded Douyin videos stay on disk, so offer the original file itself.
  const saveVideo = () => {
    // `document` here is the mindmap, so reach for the real DOM through window.
    const link = window.document.createElement('a');
    const suffix = ((asset.media_path || '').match(/\.([a-z0-9]+)$/i)?.[1] || 'mp4').toLowerCase();
    link.href = '/api/v2/assets/' + encodeURIComponent(asset.id) + '/media';
    link.download = safeFilePart(asset.title, 'vinote').slice(0, 60) + '.' + suffix;
    link.rel = 'noopener';
    window.document.body.appendChild(link);
    link.click();
    link.remove();
    toast('已保存本地视频', 'success');
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(preview);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast('浏览器不允许写入剪贴板', 'error');
    }
  };
  const reason = (option: ExportOption) => option.needs === 'mindmap' ? '先生成思维导图' : option.needs === 'cards' ? '还没有知识卡片' : '转录完成后可导出';

  return (
    <section className="hue-export grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(420px,0.9fr)]" aria-labelledby="asset-export-heading">
      <div className="rounded-[22px] bg-card p-5 shadow-card ring-1 ring-line sm:p-6">
        <h2 id="asset-export-heading" className="title-font flex items-center gap-2 text-[20px] font-semibold text-ink"><Download size={19} className="text-export" />导出</h2>
        <p className="mt-1 text-[12.5px] text-ink-3">选一种格式预览，再一键下载。导出内容不包含本机文件路径。</p>
        {asset.media_path && (
          <div className="mt-4 flex items-center gap-3 rounded-[16px] bg-paper/60 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-card text-ink-3 ring-1 ring-line-2"><Clapperboard size={16} strokeWidth={2.1} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-semibold text-ink">无水印原视频</span>
              <span className="mt-0.5 block text-[11.5px] leading-5 text-ink-3">已保存在本机，可直接播放或另存一份</span>
            </span>
            <button type="button" onClick={saveVideo} className="btn btn-hue btn-sm hue-export shrink-0"><Download size={13} />保存视频</button>
          </div>
        )}
        <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
          {EXPORTS.map((option) => {
            const Icon = option.icon;
            const enabled = available(option);
            const selected = option.format === format;
            return (
              <div key={option.format} className="relative">
                {selected && <motion.span layoutId="export-pick" transition={spring.snappy} className="absolute inset-0 rounded-[16px] ring-2 ring-export/60" />}
                <button
                  type="button" onClick={() => setFormat(option.format)}
                  className={clsx('relative flex w-full items-start gap-3 rounded-[16px] p-3.5 text-left transition-colors', selected ? 'bg-[color-mix(in_oklab,var(--color-export)_7%,var(--color-card))]' : 'bg-paper/60 hover:bg-paper-2', !enabled && 'opacity-55')}
                >
                  <span className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]', selected ? 'hue-tile' : 'bg-card text-ink-3 ring-1 ring-line-2')}><Icon size={16} strokeWidth={2.1} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                      {option.label}
                      <span className="timecode rounded-[5px] bg-paper-2 px-1 py-px text-[10px] font-semibold uppercase text-ink-3">.{option.extension}</span>
                      {done.has(option.format) && <CheckCircle2 size={13} className="text-success" />}
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-5 text-ink-3">{enabled ? option.description : reason(option)}</span>
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-[420px] flex-col overflow-hidden rounded-[22px] bg-[#16191f] shadow-float ring-1 ring-black/10 xl:sticky xl:top-20">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" /><span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" /><span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" /></span>
            <span className="truncate font-mono text-[11.5px] text-white/55">{exportFilename(asset, active)}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" disabled={!preview} onClick={() => void copy()} className="inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-white/10 px-2.5 text-[12px] font-semibold text-white/85 transition hover:bg-white/15 disabled:opacity-40">
              {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? '已复制' : '复制'}
            </button>
            <button type="button" disabled={!available(active)} onClick={() => download(active)} className="btn btn-hue btn-sm hue-export"><Download size={13} />下载</button>
          </div>
        </div>
        <AnimatePresence mode="wait">
          <motion.pre
            key={active.format}
            initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.2 }}
            className="no-scrollbar m-0 max-h-[min(64vh,620px)] min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-5 py-4 font-mono text-[12px] leading-[1.7] text-[#d9dde6]"
          >
            {previewText || (active.needs === 'mindmap' ? '这个资产还没有思维导图。到「思维导图」页生成后即可导出大纲。' : active.needs === 'cards' ? '这个资产还没有知识卡片。' : '转录完成后即可预览导出内容。')}
          </motion.pre>
        </AnimatePresence>
        <div className="flex items-center gap-2 border-t border-white/10 px-4 py-2.5 text-[11px] text-white/45">
          <Layers3 size={12} />{rows.length} 句原文 · {asset.flashcards.length} 张卡片 · {document ? '含导图' : '无导图'}
        </div>
      </div>
    </section>
  );
}

