import type { AgentVideo } from '../types';

type SessionStorage = Pick<Storage, 'getItem' | 'setItem'>;
const SESSION_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const LEGACY_SESSION_STORAGE_KEY = 'vinote-search-session-id';
const RECENT_SESSION_STORAGE_KEY = 'vinote-search-recent-session-ids';
const MAX_RECENT_SESSIONS = 8;

export interface SearchSessionSnapshot {
  session_id: string;
  title?: string;
  messages: {
    role: 'user' | 'assistant';
    content: string;
    steps?: string[];
    videos?: AgentVideo[];
    video_start?: number;
    imported?: { asset_id: string; job_id: string; title: string };
  }[];
  videos: AgentVideo[];
  updated_at?: string;
}

export interface SearchSessionSummary {
  session_id: string;
  title: string;
  updated_at?: string;
}

interface RestoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  thinking?: string[];
  videos?: AgentVideo[];
  videosByPlatform?: Record<string, AgentVideo[]>;
  allVideos?: AgentVideo[];
  videoStart?: number;
  imported?: { asset_id: string; job_id: string; title: string };
}

function safeStorage(storage?: SessionStorage): SessionStorage | undefined {
  try {
    return storage ?? globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** Read the old fixed session only when the caller explicitly asks for it. */
export function getLegacySearchSessionId(storage?: SessionStorage): string | null {
  const target = safeStorage(storage);
  try {
    const value = target?.getItem(LEGACY_SESSION_STORAGE_KEY);
    return isSearchSessionId(value) ? value : null;
  } catch {
    return null;
  }
}

export function getRecentSearchSessionIds(storage?: SessionStorage): string[] {
  const target = safeStorage(storage);
  if (!target) return [];
  try {
    const parsed = JSON.parse(target.getItem(RECENT_SESSION_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((value): value is string => isSearchSessionId(value)))].slice(0, MAX_RECENT_SESSIONS);
  } catch {
    return [];
  }
}

/** Persist only opaque session IDs; transcript, prompts, and results stay server-side. */
export function rememberSearchSessionId(sessionId: string, storage?: SessionStorage): string[] {
  if (!isSearchSessionId(sessionId)) return getRecentSearchSessionIds(storage);
  const next = [sessionId, ...getRecentSearchSessionIds(storage).filter((value) => value !== sessionId)].slice(0, MAX_RECENT_SESSIONS);
  const target = safeStorage(storage);
  try {
    target?.setItem(RECENT_SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Recent-session navigation still works when storage is unavailable.
  }
  return next;
}

export function getSearchSessionUrl(sessionId: string, ask?: string): string {
  const params = new URLSearchParams({ session: sessionId });
  if (ask?.trim()) params.set('ask', ask.trim());
  return '/search?' + params.toString();
}

export function isSearchSessionId(value: string | null | undefined): value is string {
  return typeof value === 'string' && SESSION_PATTERN.test(value);
}

export function readSearchRoute(params: URLSearchParams): { sessionId: string | null; ask: string | null } {
  const values = params.getAll('session');
  return {
    sessionId: values.length === 1 && isSearchSessionId(values[0]) ? values[0] : null,
    ask: params.get('ask')?.trim() || null,
  };
}

export function createSearchSessionId(): string {
  return globalThis.crypto?.randomUUID?.() ?? ['session', Date.now(), Math.random().toString(36).slice(2, 11)].join('_');
}

export function groupSearchVideos(videos: AgentVideo[]): Record<string, AgentVideo[]> {
  const grouped: Record<string, AgentVideo[]> = Object.create(null);
  for (const video of videos) {
    const platform = video.platform || 'unknown';
    (grouped[platform] ??= []).push(video);
  }
  return grouped;
}

export function restoreSearchMessages(session: SearchSessionSnapshot): RestoredMessage[] {
  const timestamp = new Date(session.updated_at || Date.now());
  const validTimestamp = Number.isNaN(timestamp.getTime()) ? new Date() : timestamp;
  const hasPerTurnVideos = session.messages.some((message) => message.role === 'assistant' && Array.isArray(message.videos));
  const messages: RestoredMessage[] = session.messages.map((message, index) => ({
    id: `restored-${index}`,
    role: message.role,
    content: message.content,
    timestamp: validTimestamp,
    ...(Array.isArray(message.steps) ? { thinking: message.steps } : {}),
    ...(Array.isArray(message.videos)
      ? { videos: message.videos, allVideos: message.videos, videosByPlatform: groupSearchVideos(message.videos), videoStart: message.video_start ?? 0 }
      : {}),
    ...(message.imported ? { imported: message.imported } : {}),
  }));
  if (!hasPerTurnVideos && session.videos.length > 0) {
    let target = messages.length - 1;
    while (target >= 0 && messages[target].role !== 'assistant') target--;
    if (target < 0) {
      target = messages.length;
      messages.push({ id: `restored-${target}`, role: 'assistant', content: '', timestamp: validTimestamp });
    }
    messages[target].videos = session.videos;
    messages[target].allVideos = session.videos;
    messages[target].videosByPlatform = groupSearchVideos(session.videos);
  }
  return messages;
}
