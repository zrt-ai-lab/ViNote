export interface Asset {
  id: string;
  title: string;
  source_type: 'url' | 'upload' | 'local';
  source_uri: string | null;
  platform: string | null;
  platform_video_id: string | null;
  /** A file kept on this machine; Douyin downloads use it while source_uri keeps the link. */
  media_path?: string | null;
  content_hash: string | null;
  duration_ms: number | null;
  created_at: string;
  deleted_at: string | null;
}

export interface Job {
  id: string;
  asset_id: string;
  kind: string;
  status: string;
  stage: string | null;
  error: string | null;
  attempt: number;
  created_at?: string;
  updated_at?: string;
  progress?: number | null;
  message?: string | null;
  asset_title?: string | null;
  source_type?: Asset['source_type'];
  source_uri?: string | null;
  preview?: { start_ms: number; end_ms: number; text: string } | null;
}
export interface Segment { id: string; start_ms: number; end_ms: number; text: string; edited_text: string | null; speaker: string | null; language: string | null; confidence: number | null; }
export interface Flashcard {
  id: string;
  asset_id: string;
  segment_id: string | null;
  question: string;
  answer: string;
  review_state: 'new' | 'remembered' | 'unsure' | 'forgotten';
  next_review_at: string | null;
  created_at: string;
  kind?: string | null;
  points?: string[];
  example?: string | null;
  review_streak?: number;
  review_hint?: string;
  asset_title?: string;
  start_ms?: number | null;
}
export interface GeneratedFlashcards { asset_id: string; created_count: number; existing_count: number; cards: Flashcard[]; mode?: 'ai' | 'basic'; replaced_count?: number; warning?: string | null; }
export interface MindmapCitation { segment_id: string; start_ms: number; end_ms: number; }
export interface MindmapNode { id: string; title: string; type: string; summary: string; citations: MindmapCitation[]; children: MindmapNode[]; ordered?: boolean; }
export interface MindmapDocument { version: 2; asset_id: string; title: string; summary: string; root: MindmapNode; }
export interface Chapter { title: string; summary: string; start_ms: number; end_ms: number; kind: string; }
export interface AssetDetail extends Asset { jobs: Job[]; artifacts: Record<string, unknown>[]; segments: Segment[]; highlights: Record<string, unknown>[]; flashcards: Flashcard[]; mindmap?: MindmapDocument | null; chapters?: Chapter[]; summary?: string; knowledge_pending?: string[]; pipeline_failures?: Record<string, string>; }
export interface AssetQuestionCitation { label?: string; segment_id?: string; start_ms: number; end_ms: number; quote: string; }
export interface AssetQuestionMessage { role: 'user' | 'assistant'; content: string; citations?: AssetQuestionCitation[]; }
export interface AssetQuestionHistory { messages: AssetQuestionMessage[]; }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...init?.headers } });
  if (!response.ok) { const body = await response.json().catch(() => null) as { detail?: string } | null; throw new Error(body?.detail || ('请求失败（' + response.status + '）')); }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export const listAssets = () => request<Asset[]>('/api/v2/assets');

export interface ReviewSummary { due: number; total: number; learned: number; by_asset: { asset_id: string; title: string; due: number }[] }
export const getReviewSummary = () => request<ReviewSummary>('/api/v2/review/summary');
export const getReviewQueue = (limit = 30, assetId?: string) => request<Flashcard[]>('/api/v2/review?limit=' + limit + (assetId ? '&asset_id=' + encodeURIComponent(assetId) : ''));
export const rateCard = (cardId: string, state: ReviewState) => request<Flashcard>('/api/v2/review/' + encodeURIComponent(cardId), { method: 'POST', body: JSON.stringify({ state }) });

export interface HighlightRow { id: string; asset_id: string; segment_id: string | null; start_ms: number; end_ms: number; text_snapshot: string; user_note: string | null; created_at: string; asset_title: string; platform: string | null; source_uri: string | null; source_type: Asset['source_type']; }
export const listAllHighlights = (q = '') => request<HighlightRow[]>('/api/v2/highlights' + (q.trim() ? '?q=' + encodeURIComponent(q.trim()) : ''));
export const deleteHighlight = (id: string) => request<void>('/api/v2/highlights/' + encodeURIComponent(id), { method: 'DELETE' });

export interface SeriesItem { index: number; title: string; url: string; duration_ms: number; exists: boolean; asset_id: string | null }
export interface LinkPreview { kind: 'single' | 'series'; title: string; items: SeriesItem[] }
export const previewLink = (url: string, signal?: AbortSignal) => request<LinkPreview>('/api/v2/import/preview?url=' + encodeURIComponent(url), { signal });
export const importSeries = (items: { url: string; title: string }[]) => request<{ created: number; skipped: number; assets: { asset_id: string; title: string; duplicate: boolean }[] }>('/api/v2/import/series', { method: 'POST', body: JSON.stringify({ items }) });
export const getAsset = (id: string) => request<AssetDetail>('/api/v2/assets/' + encodeURIComponent(id));
export const generateFlashcards = (id: string) => request<GeneratedFlashcards>('/api/v2/assets/' + encodeURIComponent(id) + '/flashcards/generate', { method: 'POST' });
export const createAsset = (payload: Pick<Asset, 'title' | 'source_type' | 'source_uri'>) => request<Asset & { duplicate?: boolean }>('/api/v2/assets', { method: 'POST', body: JSON.stringify(payload) });
export const uploadAsset = (file: File) => { const data = new FormData(); data.append('file', file); return request<{ asset: Asset; job: Job }>('/api/v2/assets/upload', { method: 'POST', body: data }); };
export const createTranscriptionJob = (id: string) => request<Job>('/api/v2/assets/' + encodeURIComponent(id) + '/jobs', { method: 'POST' });
export const cancelJob = (id: string) => request<Job>('/api/v2/jobs/' + encodeURIComponent(id) + '/cancel', { method: 'POST' });
export const getAssetQuestions = (id: string, signal?: AbortSignal) => request<AssetQuestionHistory>('/api/v2/assets/' + encodeURIComponent(id) + '/questions', { signal });
export const createHighlight = (id: string, body: { start_ms: number; end_ms: number; text_snapshot: string; segment_id?: string; user_note?: string }) => request<Record<string, unknown>>('/api/v2/assets/' + encodeURIComponent(id) + '/highlights', { method: 'POST', body: JSON.stringify(body) });
export const createFlashcard = (id: string, body: { question: string; answer: string; segment_id?: string }) => request<Record<string, unknown>>('/api/v2/assets/' + encodeURIComponent(id) + '/flashcards', { method: 'POST', body: JSON.stringify(body) });
export interface Health { status: string; openai_configured: boolean; openai_model?: string; openai_base_url?: string; openai_source?: string }
export const getHealth = () => request<Health>('/health');
export const deleteAsset = (id: string) => request<void>('/api/v2/assets/' + encodeURIComponent(id), { method: 'DELETE' });
export const restoreAsset = (id: string) => request<Asset>('/api/v2/assets/' + encodeURIComponent(id) + '/restore', { method: 'POST' });
export const listTrash = () => request<{ retention_days: number; items: Asset[] }>('/api/v2/trash');
/** ids = null empties the whole recycle bin. */
export const purgeTrash = (ids: string[] | null) => request<{ deleted: number }>('/api/v2/trash/purge', { method: 'POST', body: JSON.stringify(ids === null ? { all: true } : { asset_ids: ids }) });
export type ReviewState = 'remembered' | 'unsure' | 'forgotten';
export const reviewFlashcard = (assetId: string, cardId: string, state: ReviewState) => request<Flashcard>('/api/v2/assets/' + encodeURIComponent(assetId) + '/flashcards/' + encodeURIComponent(cardId) + '/review', { method: 'POST', body: JSON.stringify({ state }) });
export interface AISettings { configured: boolean; base_url: string; model: string; reasoning_effort: string | null; embedding_model: string; api_key_saved: boolean; source: 'environment' | 'page'; }
export const getAISettings = () => request<AISettings>('/api/v2/settings/ai');
export const saveAISettings = (payload: { base_url: string; model: string; reasoning_effort?: string | null; embedding_model?: string; api_key?: string; clear_api_key?: boolean }) => request<AISettings>('/api/v2/settings/ai', { method: 'PUT', body: JSON.stringify(payload) });
export const testAISettings = (payload: { base_url: string; model: string; api_key?: string }) => request<{ ok: boolean; message: string; model: string }>('/api/v2/settings/ai/test', { method: 'POST', body: JSON.stringify(payload) });
export type CookiePlatform = 'bilibili' | 'douyin';
export type CookieStatus = Record<CookiePlatform, boolean>;
export const getCookieSettings = () => request<CookieStatus>('/api/v2/settings/cookies');
export const saveCookieSettings = (platform: CookiePlatform, content: string) => request<CookieStatus>('/api/v2/settings/cookies/' + platform, { method: 'PUT', body: JSON.stringify({ content }) });
export const clearCookieSettings = (platform: CookiePlatform) => request<CookieStatus>('/api/v2/settings/cookies/' + platform, { method: 'DELETE' });
export const listAIModels = (payload: { base_url: string; api_key?: string }) => request<{ models: string[] }>('/api/v2/settings/ai/models', { method: 'POST', body: JSON.stringify(payload) });
export const getDashboard = () => request<{ recent_assets: Asset[]; failed_jobs: number; due_cards: number }>('/api/v2/dashboard');
export const listTasks = () => request<Job[]>('/api/v2/tasks');
export const listSearchSessions = (limit = 8) => request<{ session_id: string; title: string; updated_at?: string }[]>('/api/v2/search/sessions?limit=' + limit);
/** ids = null clears every search conversation. */
export const deleteSearchSessions = (ids: string[] | null) => request<{ deleted: number }>('/api/v2/search/sessions/delete', { method: 'POST', body: JSON.stringify(ids === null ? { all: true } : { session_ids: ids }) });

export type KnowledgeKind = 'title' | 'transcript' | 'card' | 'mindmap' | 'highlight' | 'qa';
export interface KnowledgeStats { backend: 'sqlite' | 'postgres'; database: string; vector_backend: 'pgvector' | 'blob'; embedding_model: string; assets: number; documents: number; chunks: number; vectors: number; last_indexed_at: string | null; }
export interface KnowledgeHit { id: string; asset_id: string; asset_title: string; kind: KnowledgeKind; kind_label: string; ref_id: string | null; start_ms: number | null; end_ms: number | null; text: string; platform: string | null; source_type: Asset['source_type']; source_uri: string | null; duration_ms: number | null; score: number; bm25_rank: number | null; vector_rank: number | null; similarity: number | null; }
export interface KnowledgeSearch { query: string; terms: string[]; hits: KnowledgeHit[]; mode: 'hybrid' | 'bm25'; elapsed_ms: number; }
export interface KnowledgeSource { label: string; asset_id: string; asset_title: string; kind: KnowledgeKind; start_ms: number | null; end_ms: number | null; quote: string; source_type?: Asset['source_type']; source_uri?: string | null; }
export interface KnowledgeMessage { role: 'user' | 'assistant'; content: string; citations: KnowledgeSource[]; }
export interface KnowledgeThread { id: string; title: string; updated_at: string; turns?: number; messages?: KnowledgeMessage[]; }
export const getKnowledgeStats = () => request<KnowledgeStats>('/api/v2/knowledge/stats');
export const reindexKnowledge = () => request<{ assets: number; indexed: number; unchanged: number; chunks: number; vectors: number }>('/api/v2/knowledge/reindex', { method: 'POST' });
export const searchKnowledge = (q: string, limit = 20, signal?: AbortSignal) => request<KnowledgeSearch>('/api/v2/knowledge/search?limit=' + limit + '&q=' + encodeURIComponent(q), { signal });
export const listKnowledgeThreads = (limit = 100) => request<KnowledgeThread[]>('/api/v2/knowledge/threads?limit=' + limit);
/** ids = null clears every Q&A record. */
export const deleteKnowledgeThreads = (ids: string[] | null) => request<{ deleted: number }>('/api/v2/knowledge/threads/delete', { method: 'POST', body: JSON.stringify(ids === null ? { all: true } : { thread_ids: ids }) });
export const getKnowledgeThread = (id: string, signal?: AbortSignal) => request<KnowledgeThread>('/api/v2/knowledge/threads/' + encodeURIComponent(id), { signal });
export const deleteKnowledgeThread = (id: string) => request<void>('/api/v2/knowledge/threads/' + encodeURIComponent(id), { method: 'DELETE' });


export interface SummaryNote { start_ms: number; title: string; text: string }
export interface AssetSummary {
  status: 'unavailable' | 'idle' | 'running' | 'done' | 'error';
  phase: 'idle' | 'listening' | 'noting' | 'summarizing' | 'done' | 'error';
  live: boolean; notes: SummaryNote[]; summary: string; draft: string; covered_ms: number; error: string; version: number;
  model?: string | null; updated_at?: string | null;
}
export const getSummary = (id: string) => request<AssetSummary>('/api/v2/assets/' + encodeURIComponent(id) + '/summary');
export const regenerateSummary = (id: string) => request<AssetSummary>('/api/v2/assets/' + encodeURIComponent(id) + '/summary/regenerate', { method: 'POST' });
export const summaryStreamUrl = (id: string) => '/api/v2/assets/' + encodeURIComponent(id) + '/summary/stream';
