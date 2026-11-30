const BASE = '';

export class HttpError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

async function responseError(res: Response, fallback: string): Promise<Error> {
  const payload = await res.json().catch(() => null) as { detail?: string; message?: string } | null;
  return new HttpError(payload?.detail || payload?.message || `${fallback} (${res.status})`, res.status);
}

export async function fetchJSON<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    throw await responseError(res, '请求失败');
  }
  return res.json() as Promise<T>;
}

export function streamPost(
  path: string,
  body: unknown,
  onLine: (data: unknown) => void,
  onDone?: () => void,
  onError?: (err: Error) => void,
): AbortController {
  const controller = new AbortController();
  fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok) {
        throw await responseError(res, '流式请求失败');
      }
      const reader = res.body?.getReader();
      if (!reader) throw new Error('流式响应不可用');
      const decoder = new TextDecoder();
      let buffer = '';
      const consumeLines = (flush = false) => {
        const lines = buffer.split(/\r?\n/);
        buffer = flush ? '' : (lines.pop() ?? '');
        for (const line of lines) {
          if (controller.signal.aborted) return;
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trimStart();
          if (!payload) continue;
          try {
            onLine(JSON.parse(payload));
          } catch {
            /* ignore malformed server events */
          }
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (controller.signal.aborted) return;
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        consumeLines();
      }
      buffer += decoder.decode();
      consumeLines(true);
      if (!controller.signal.aborted) onDone?.();
    })
    .catch((err: unknown) => {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
      onError?.(err instanceof Error ? err : new Error(String(err)));
    });
  return controller;
}

const COVER_HOSTS = new Set([
  'i0.hdslb.com', 'i1.hdslb.com', 'i2.hdslb.com', 'i.ytimg.com', 'i1.ytimg.com',
  'i2.ytimg.com', 'i3.ytimg.com', 'i4.ytimg.com', 'img.youtube.com', 'yt3.ggpht.com', 'yt3.googleusercontent.com',
]);

function webUrl(value?: string): URL | undefined {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\s\\]/.test(value)) return;
  try {
    const url = new URL(value.startsWith('//') ? 'https:' + value : value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port) return url;
  } catch { /* An incomplete URL in a saved search is not a cover. */ }
}

export function proxyImageUrl(value?: string): string | undefined {
  const url = webUrl(value);
  if (!url || !COVER_HOSTS.has(url.hostname)) return;
  url.protocol = 'https:';
  url.hash = '';
  return '/api/proxy-image?url=' + encodeURIComponent(url.href);
}

/** Stored URLs first, then a platform cover derived from the original video link. */
export function videoCoverSources(video: { url: string; cover?: string; thumbnail?: string }): string[] {
  const sources = new Set([proxyImageUrl(video.cover), proxyImageUrl(video.thumbnail)]);
  const url = webUrl(video.url);
  if (url) {
    const [, route, id] = url.pathname.split('/');
    if (['www.bilibili.com', 'm.bilibili.com', 'bilibili.com'].includes(url.hostname) && route === 'video'
      && /^(?:BV[A-Za-z0-9]{10}|av[1-9][0-9]{0,18})$/.test(id ?? '')) {
      sources.add('/api/proxy-image?bili_id=' + id);
    } else {
      let ytId: string | null = null;
      if (url.hostname === 'youtu.be') ytId = route;
      if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
        ytId = route === 'watch' ? url.searchParams.get('v') : ['shorts', 'embed', 'live'].includes(route) ? id : null;
      }
      if (ytId && /^[A-Za-z0-9_-]{11}$/.test(ytId)) sources.add(proxyImageUrl('https://i.ytimg.com/vi/' + ytId + '/hqdefault.jpg'));
    }
  }
  return [...sources].filter((source): source is string => source !== undefined);
}

