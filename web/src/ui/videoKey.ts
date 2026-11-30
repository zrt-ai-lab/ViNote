/** Stable identity for a video link, so search results can be matched with library assets. */
export function videoKey(value?: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.startsWith('//') ? 'https:' + value : value);
    const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
    if (host === 'bilibili.com') {
      const id = url.pathname.match(/\/video\/(BV[A-Za-z0-9]{10}|av\d+)/i)?.[1];
      if (id) {
        const page = url.searchParams.get('p');
        return 'bili:' + id + (page && page !== '1' ? ':p' + page : '');
      }
    }
    if (host === 'youtube.com' || host === 'youtu.be') {
      const id = host === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v') || url.pathname.match(/\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
      if (id) return 'yt:' + id;
    }
    return host + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}
