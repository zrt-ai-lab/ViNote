// ============================================================
// Type definitions for ViNote frontend
// ============================================================

export interface TaskStatus {
  status: 'queued' | 'processing' | 'completed' | 'error' | 'cancelled';
  progress: number;
  message: string;
  type?: string;
  video_title?: string;
  script?: string;
  summary?: string;
  raw_script?: string;
  mindmap?: string;
  error?: string;
  transcript?: string;
  script_path?: string;
  summary_path?: string;
  transcript_filename?: string;
  summary_filename?: string;
  short_id?: string;
  safe_title?: string;
  detected_language?: string;
  summary_language?: string;
  raw_script_filename?: string;
  mindmap_filename?: string;
  translation?: string;
  translation_path?: string;
  translation_filename?: string;
  warnings?: string[];
}

export interface VideoInfo {
  title: string;
  duration: number;
  thumbnail?: string;
  description?: string;
  uploader?: string;
  embed_url?: string;
  formats?: { height: number; quality: string; filesize_string: string }[];
}

// Search Agent types
export type AgentMessageType =
  | 'text_chunk'
  | 'thinking'
  | 'video_list'
  | 'progress'
  | 'notes_complete'
  | 'generate_notes_command'
  | 'generation_id'
  | 'error'
  | 'cancelled'
  | 'done';

export interface AgentSSEData {
  type: AgentMessageType;
  content?: string;
  data?: AgentVideoListData | AgentNotesData | AgentGenerateCommand;
  progress?: number;
  message?: string;
  generation_id?: string;
}

export interface AgentVideo {
  title: string;
  url: string;
  cover?: string;
  thumbnail?: string;
  duration?: string;
  author?: string;
  platform?: string;
}

export interface AgentVideoListData {
  videos: AgentVideo[];
}

export interface AgentNotesData {
  video_title?: string;
  title?: string;
  summary?: string;
  transcript?: string;
  mindmap?: string;
  translation?: string;
  files?: {
    transcript_filename?: string;
    transcript?: string;
    summary_filename?: string;
    summary?: string;
    raw_transcript_filename?: string;
    raw?: string;
    mindmap_filename?: string;
    translation_filename?: string;
  };
}

export interface AgentGenerateCommand {
  video_index: number;
  video_url: string;
  video_title: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  videos?: AgentVideo[];
  videosByPlatform?: Record<string, AgentVideo[]>;
  thinking?: string[];
  error?: string;
  imported?: {
    asset_id: string;
    job_id: string;
    title: string;
  };
  progress?: { percent: number; message: string };
  notesResult?: AgentNotesData;
  generationId?: string;
  isStreaming?: boolean;
}

// Batch processing types
export interface BatchTaskInfo {
  task_id: string;
  short_id: string;
  video_title: string;
  status: 'queued' | 'processing' | 'completed' | 'error' | 'cancelled';
  progress: number;
  message: string;
  error?: string;
}

export interface BatchStatus {
  batch_id: string;
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  processing: number;
  tasks: BatchTaskInfo[];
}

// Directory scan types
export interface ScannedFile {
  path: string;
  name: string;
  size: number;
  size_display: string;
}

export interface ScanResult {
  directory: string;
  files: ScannedFile[];
  total: number;
}

export interface PlaylistEntry {
  id: string;
  title: string;
  url: string;
  duration: number;
  thumbnail?: string;
  index: number;
}

export interface PlaylistInfo {
  title: string;
  uploader: string;
  entries: PlaylistEntry[];
  total: number;
  truncated: boolean;
}

export interface QASource {
  short_id: string;
  title: string;
  url: string;
  content_field: 'summary' | 'transcript';
}

export interface QAMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  sequence: number;
  created_at: string;
}

export interface QASession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  sources: QASource[];
  messages: QAMessage[];
}

export interface QASessionSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  source_count: number;
  message_count: number;
}

// Category types
export interface Category {
  id: number;
  name: string;
  sort_order: number;
  is_system: boolean;
  created_at: string;
  note_count: number;
}

// Completed task with inline tags/category (from SQLite)
export interface CompletedTask {
  task_id: string;
  video_title: string;
  type: 'notes' | 'qa';
  has_summary: boolean;
  has_transcript: boolean;
  category: string;
  category_id: number | null;
  tags: string[];
  created_at: string;
  url: string;
  source: string;
  batch_id: string;
}

export interface CompletedTasksResponse {
  tasks: CompletedTask[];
  total: number;
  page: number;
  page_size: number;
}
