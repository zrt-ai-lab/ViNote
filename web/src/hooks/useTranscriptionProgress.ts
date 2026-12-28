import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchJSON } from '../api/client';
import {
  appendPreview,
  connectionErrorText,
  isTerminalJobStatus,
  parseJobEvent,
  parseJobSnapshot,
  parseServerTimestamp,
  type JobEvent,
  type JobPreview,
  type JobRecord,
} from '../components/TranscriptionProgress.model';

export type ProgressConnection = 'checking' | 'live' | 'polling' | 'retrying';

export interface TranscriptionProgressState {
  job: JobRecord | null;
  events: JobEvent[];
  previews: JobPreview[];
  connection: ProgressConnection;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  elapsedMs: number;
  /** Try the connection again right now instead of waiting for the next poll. */
  retry: () => void;
}

const EMPTY_STATE: TranscriptionProgressState = {
  job: null,
  events: [],
  previews: [],
  connection: 'checking',
  error: null,
  startedAt: null,
  finishedAt: null,
  elapsedMs: 0,
  retry: () => undefined,
};

export function useTranscriptionProgress(jobId: string, onTerminal?: () => void): TranscriptionProgressState {
  const onTerminalRef = useRef(onTerminal);
  const [state, setState] = useState<TranscriptionProgressState>(EMPTY_STATE);
  const retryRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);

  useEffect(() => {
    let disposed = false;
    let stream: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let pollingTimer: ReturnType<typeof setTimeout> | undefined;
    let syncPromise: Promise<void> | null = null;
    let lastEventId = 0;
    let reconnectAttempt = 0;
    let terminalNotified = false;

    const clearTimers = () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pollingTimer) clearTimeout(pollingTimer);
      reconnectTimer = undefined;
      pollingTimer = undefined;
    };

    const stopStream = () => {
      stream?.close();
      stream = null;
    };

    const finishIfTerminal = (status: string, finishedAt: string | null) => {
      if (!isTerminalJobStatus(status) || terminalNotified) return;
      terminalNotified = true;
      clearTimers();
      stopStream();
      if (!disposed) {
        onTerminalRef.current?.();
        setState((previous) => ({ ...previous, finishedAt: finishedAt || previous.finishedAt }));
      }
    };

    const applySnapshot = (raw: unknown) => {
      const snapshot = parseJobSnapshot(raw);
      if (!snapshot || snapshot.id !== jobId) throw new Error('任务响应与当前资产不匹配');
      if (disposed) return;
      setState((previous) => {
        const nextJob: JobRecord = {
          ...previous.job,
          ...snapshot,
          progress: snapshot.progress ?? previous.job?.progress ?? null,
          message: snapshot.message ?? previous.job?.message ?? null,
        };
        const startedAt = previous.startedAt || snapshot.created_at;
        const elapsedMs = startedAt ? Math.max(0, Date.now() - parseServerTimestamp(startedAt)) : previous.elapsedMs;
        return { ...previous, job: nextJob, startedAt, elapsedMs, error: null };
      });
    };

    const applyEvent = (event: JobEvent) => {
      if (disposed || event.job_id !== jobId || event.id <= lastEventId) return;
      lastEventId = event.id;
      setState((previous) => {
        const nextJob: JobRecord = {
          ...previous.job,
          id: jobId,
          status: event.status,
          stage: event.stage,
          attempt: event.attempt,
          error: event.error,
          created_at: previous.job?.created_at || event.created_at,
          progress: event.progress,
          message: event.message,
        };
        const events = [...previous.events, event].slice(-80);
        const startedAt = previous.startedAt || event.created_at;
        return {
          ...previous,
          job: nextJob,
          events,
          previews: appendPreview(previous.previews, event.preview),
          startedAt,
          elapsedMs: startedAt ? Math.max(0, Date.now() - parseServerTimestamp(startedAt)) : previous.elapsedMs,
          error: null,
        };
      });
      finishIfTerminal(event.status, event.created_at);
    };

    const sync = (): Promise<void> => {
      if (syncPromise) return syncPromise;
      const afterId = lastEventId;
      const jobPath = '/api/v2/jobs/' + encodeURIComponent(jobId);
      syncPromise = Promise.allSettled([
        fetchJSON<unknown>(jobPath),
        fetchJSON<unknown>(jobPath + '/events?after_id=' + afterId),
      ]).then(([snapshotResult, eventsResult]) => {
        if (snapshotResult.status === 'rejected') throw snapshotResult.reason;
        if (disposed) return;
        applySnapshot(snapshotResult.value);
        if (eventsResult.status === 'fulfilled' && Array.isArray(eventsResult.value)) {
          eventsResult.value
            .map((event) => parseJobEvent(event))
            .filter((event): event is JobEvent => event !== null)
            .sort((left, right) => left.id - right.id)
            .forEach(applyEvent);
        }
        const finalStatus = parseJobSnapshot(snapshotResult.value)?.status;
        if (finalStatus) finishIfTerminal(finalStatus, parseJobSnapshot(snapshotResult.value)?.updated_at || parseJobSnapshot(snapshotResult.value)?.created_at || null);
        if (!disposed && !terminalNotified) setState((previous) => ({ ...previous, connection: 'polling', error: null }));
      }).finally(() => {
        syncPromise = null;
      });
      return syncPromise;
    };

    const schedulePolling = () => {
      if (disposed || terminalNotified || pollingTimer) return;
      pollingTimer = setTimeout(() => {
        pollingTimer = undefined;
        void sync().catch((error) => {
          if (!disposed) setState((previous) => ({ ...previous, connection: 'retrying', error: connectionErrorText(error, '暂时无法读取任务状态') }));
        }).finally(() => schedulePolling());
      }, 3000);
    };

    const openStream = () => {
      if (disposed || terminalNotified || stream) return;
      if (typeof EventSource === 'undefined') {
        if (!disposed) setState((previous) => ({ ...previous, connection: 'polling' }));
        schedulePolling();
        return;
      }
      const path = '/api/v2/jobs/' + encodeURIComponent(jobId) + '/events/stream?after_id=' + lastEventId;
      try {
        stream = new EventSource(path);
      } catch {
        handleStreamFailure();
        return;
      }
      stream.onopen = () => {
        reconnectAttempt = 0;
        if (pollingTimer) clearTimeout(pollingTimer);
        pollingTimer = undefined;
        if (!disposed) setState((previous) => ({ ...previous, connection: 'live', error: null }));
      };
      stream.onmessage = (message) => {
        let raw: unknown;
        try {
          raw = JSON.parse(message.data) as unknown;
        } catch {
          return;
        }
        const event = parseJobEvent(raw, message.lastEventId);
        if (event) applyEvent(event);
      };
      stream.onerror = handleStreamFailure;
    };

    const scheduleReconnect = () => {
      if (disposed || terminalNotified || reconnectTimer) return;
      const delay = Math.min(10000, 500 * 2 ** reconnectAttempt);
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        openStream();
      }, delay);
    };

    const handleStreamFailure = () => {
      if (disposed || terminalNotified) return;
      stopStream();
      if (!disposed) setState((previous) => ({ ...previous, connection: 'retrying' }));
      void sync().catch((error) => {
        if (!disposed) setState((previous) => ({ ...previous, connection: 'polling', error: connectionErrorText(error, '实时连接暂时不可用') }));
      }).finally(() => {
        schedulePolling();
        scheduleReconnect();
      });
    };

    retryRef.current = () => {
      if (disposed || terminalNotified) return;
      reconnectAttempt = 0;
      clearTimers();
      stopStream();
      setState((previous) => ({ ...previous, connection: previous.job ? 'retrying' : 'checking', error: null }));
      void sync().then(() => {
        if (!disposed && !terminalNotified) openStream();
      }).catch((error) => {
        if (!disposed) setState((previous) => ({ ...previous, connection: 'polling', error: connectionErrorText(error, '任务状态读取失败') }));
        schedulePolling();
        scheduleReconnect();
      });
    };

    void sync().then(() => {
      if (!disposed && !terminalNotified) openStream();
    }).catch((error) => {
      if (!disposed) {
        setState((previous) => ({ ...previous, connection: 'polling', error: connectionErrorText(error, '任务状态读取失败') }));
        schedulePolling();
        scheduleReconnect();
      }
    });

    return () => {
      disposed = true;
      retryRef.current = () => undefined;
      clearTimers();
      stopStream();
    };
  }, [jobId]);

  const retry = useCallback(() => retryRef.current(), []);

  useEffect(() => {
    if (!state.startedAt || isTerminalJobStatus(state.job?.status)) return;
    const timer = setInterval(() => {
      setState((previous) => ({
        ...previous,
        elapsedMs: Math.max(0, Date.now() - parseServerTimestamp(previous.startedAt) || 0),
      }));
    }, 1000);
    return () => clearInterval(timer);
  }, [state.startedAt, state.job?.status]);

  return { ...state, retry };
}
