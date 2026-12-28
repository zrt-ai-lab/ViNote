export interface JobPreview {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface JobRecord {
  id: string;
  asset_id?: string;
  kind?: string;
  status: string;
  stage: string | null;
  attempt: number;
  error: string | null;
  created_at: string | null;
  updated_at?: string | null;
  progress: number | null;
  message: string | null;
}

export interface JobEvent extends Omit<JobRecord, 'id'> {
  id: number;
  job_id: string;
  preview: JobPreview | null;
}

export const TERMINAL_JOB_STATUSES = new Set([
  'completed',
  'partial_success',
  'failed',
  'error',
  'cancelled',
]);

export function isTerminalJobStatus(status: string | undefined): boolean {
  return Boolean(status && TERMINAL_JOB_STATUSES.has(status));
}

const NETWORK_FAILURE_MESSAGES = new Set([
  'Failed to fetch',
  'Load failed',
  'NetworkError when attempting to fetch resource.',
  'Network request failed',
]);

export const NETWORK_UNAVAILABLE_TEXT = '无法连接本地服务，请确认 ViNote 仍在运行，恢复后会自动同步。';

/** fetch rejects with a bare TypeError when the local backend is down; say what happened instead. */
export function connectionErrorText(error: unknown, fallback: string): string {
  if (error instanceof TypeError) return NETWORK_UNAVAILABLE_TEXT;
  if (error instanceof Error && NETWORK_FAILURE_MESSAGES.has(error.message)) return NETWORK_UNAVAILABLE_TEXT;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function normaliseProgress(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

export function normalisePreview(value: unknown): JobPreview | null {
  if (!value || typeof value !== 'object') return null;
  const preview = value as Record<string, unknown>;
  if (
    typeof preview.start_ms !== 'number' ||
    typeof preview.end_ms !== 'number' ||
    typeof preview.text !== 'string' ||
    !preview.text.trim()
  ) return null;
  return {
    start_ms: Math.max(0, preview.start_ms),
    end_ms: Math.max(preview.start_ms, preview.end_ms),
    text: preview.text.trim(),
  };
}

export function parseJobEvent(raw: unknown, fallbackId?: string): JobEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.id === 'number' ? value.id : Number(fallbackId);
  const jobId = typeof value.job_id === 'string' ? value.job_id : '';
  const status = typeof value.status === 'string' ? value.status : '';
  if (!Number.isSafeInteger(id) || id < 0 || !jobId || !status) return null;
  return {
    id,
    job_id: jobId,
    status,
    stage: typeof value.stage === 'string' ? value.stage : null,
    attempt: typeof value.attempt === 'number' ? value.attempt : 1,
    error: typeof value.error === 'string' ? value.error : null,
    created_at: typeof value.created_at === 'string' ? value.created_at : null,
    updated_at: null,
    progress: normaliseProgress(value.progress),
    message: typeof value.message === 'string' ? value.message : null,
    preview: normalisePreview(value.preview),
  };
}

export function parseJobSnapshot(raw: unknown): JobRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.id === 'string' ? value.id : '';
  const status = typeof value.status === 'string' ? value.status : '';
  if (!id || !status) return null;
  return {
    id,
    asset_id: typeof value.asset_id === 'string' ? value.asset_id : undefined,
    kind: typeof value.kind === 'string' ? value.kind : undefined,
    status,
    stage: typeof value.stage === 'string' ? value.stage : null,
    attempt: typeof value.attempt === 'number' ? value.attempt : 1,
    error: typeof value.error === 'string' ? value.error : null,
    created_at: typeof value.created_at === 'string' ? value.created_at : null,
    updated_at: typeof value.updated_at === 'string' ? value.updated_at : null,
    progress: normaliseProgress(value.progress),
    message: typeof value.message === 'string' ? value.message : null,
  };
}

export function appendPreview(previews: JobPreview[], preview: JobPreview | null, limit = 6): JobPreview[] {
  if (!preview) return previews;
  const same = previews.some((item) => item.start_ms === preview.start_ms && item.end_ms === preview.end_ms && item.text === preview.text);
  if (same) return previews;
  return [...previews, preview].slice(-limit);
}

export function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remaining = seconds % 60;
  if (hours > 0) return hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remaining).padStart(2, '0');
  return minutes + ':' + String(remaining).padStart(2, '0');
}

/** SQLite datetime('now') is UTC but has no timezone suffix. */
export function parseServerTimestamp(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  const normalised = value.includes('T') ? value : value.replace(' ', 'T');
  return Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalised) ? normalised : normalised + 'Z');
}

export function formatTimestamp(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  return Math.floor(totalSeconds / 60) + ':' + String(totalSeconds % 60).padStart(2, '0');
}

export function statusLabel(status: string | undefined): string {
  switch (status) {
    case 'queued': return '排队中';
    case 'running': return '处理中';
    case 'cancel_requested': return '正在取消';
    case 'completed': return '已完成';
    case 'partial_success': return '部分完成';
    case 'failed': return '处理失败';
    case 'cancelled': return '已取消';
    default: return status || '等待任务状态';
  }
}

export function stageLabel(stage: string | null | undefined): string {
  switch (stage) {
    case 'checking_subtitles': return '检查平台字幕';
    case 'waiting_model': return '等待转录引擎';
    case 'loading_model': return '加载转录模型';
    case 'download':
    case 'downloading': return '下载媒体';
    case 'parsing': return '解析字幕';
    case 'transcribing':
    case 'transcribe': return '转录语音';
    case 'saving': return '保存转录';
    case 'persisted': return '保存转录';
    case 'summarizing':
    case 'summarize': return '生成摘要';
    case 'processing': return '处理中';
    default: return stage || '等待开始';
  }
}
