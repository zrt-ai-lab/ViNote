import { useCallback, useEffect, useState } from 'react';
import { getSummary, regenerateSummary, summaryStreamUrl, type AssetSummary } from '../api/v2';

/** Follows an asset's live notes and summary: one read, then server-sent snapshots while it is being written. */
export function useLiveSummary(assetId: string, transcribing: boolean, transcriptSize: number) {
  const [data, setData] = useState<AssetSummary | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);

  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (delay: number) => { if (!closed) timer = setTimeout(() => void load(), delay); };
    const follow = () => {
      source = new EventSource(summaryStreamUrl(assetId));
      source.onmessage = (event) => {
        try {
          const value = JSON.parse(event.data) as AssetSummary;
          setData(value);
          if (value.status !== 'running') { source?.close(); source = null; if (transcribing) later(2500); }
        } catch { /* a partial frame is followed by a complete one */ }
      };
      source.onerror = () => { source?.close(); source = null; later(2500); };
    };
    async function load() {
      try {
        const value = await getSummary(assetId);
        if (closed) return;
        setData(value);
        setError('');
        if (value.status === 'running') follow();
        else if (transcribing) later(2500); // recognition has not handed over its first segments yet
      } catch (reason) {
        if (closed) return;
        setError(reason instanceof Error ? reason.message : '读取总结失败');
        later(5000);
      }
    }
    void load();
    return () => { closed = true; source?.close(); clearTimeout(timer); };
  }, [assetId, transcribing, transcriptSize, round]);

  const regenerate = useCallback(async () => {
    try {
      setData(await regenerateSummary(assetId));
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '重新总结失败');
    }
    setRound((value) => value + 1);
  }, [assetId]);

  return { data, error, regenerate };
}
