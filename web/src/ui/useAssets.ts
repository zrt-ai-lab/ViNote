import { useEffect, useState } from 'react';
import { listAssets, type Asset } from '../api/v2';
import { parseServerTime } from './time';

let cache: Asset[] | null = null;
let inflight: Promise<Asset[]> | null = null;
const listeners = new Set<() => void>();

function newestFirst(list: Asset[]): Asset[] {
  return [...list].sort((a, b) => (parseServerTime(b.created_at)?.getTime() ?? 0) - (parseServerTime(a.created_at)?.getTime() ?? 0));
}

export function refreshAssets(): Promise<Asset[]> {
  if (inflight) return inflight;
  inflight = listAssets()
    .then((list) => { cache = newestFirst(list); listeners.forEach((listener) => listener()); return cache; })
    .finally(() => { inflight = null; });
  return inflight;
}

/** One shared, newest-first asset list for the sidebar, workbench, library and palette. */
export function useAssets() {
  const [assets, setAssets] = useState<Asset[] | null>(cache);
  const [error, setError] = useState('');
  useEffect(() => {
    const listener = () => setAssets(cache);
    listeners.add(listener);
    const changed = () => { void refreshAssets().catch(() => undefined); };
    window.addEventListener('vinote:assets-changed', changed);
    refreshAssets().catch((err: unknown) => setError(err instanceof Error ? err.message : '加载失败'));
    return () => { listeners.delete(listener); window.removeEventListener('vinote:assets-changed', changed); };
  }, []);
  return { assets: assets ?? [], loading: assets === null && !error, error, refresh: refreshAssets };
}
