import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from '../api.js';
import type { InboxEntry, LiveSnapshot, ShiftSettings } from '../types.js';

export interface ShiftState {
  snapshot: LiveSnapshot | null;
  error: string | null;
  busy: boolean;
  start: (settings: ShiftSettings) => Promise<void>;
  acknowledge: (incidentId: string) => Promise<void>;
  resolve: (incidentId: string) => Promise<void>;
  fastForward: (minutes: number) => Promise<void>;
}

/**
 * Owns one live shift: starts it, polls it while it runs, and reports pages
 * that arrived since the last poll so the caller can beep.
 */
export function useShift(
  api: Api,
  onNewPages: (pages: InboxEntry[]) => void,
  pollMs = 1000,
): ShiftState {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seenPages = useRef(new Set<string>());
  const onNewPagesRef = useRef(onNewPages);
  useEffect(() => {
    onNewPagesRef.current = onNewPages;
  }, [onNewPages]);

  const accept = useCallback((next: LiveSnapshot) => {
    const fresh = next.inbox.filter((e) => !seenPages.current.has(e.page.pageId));
    for (const e of fresh) seenPages.current.add(e.page.pageId);
    setSnapshot(next);
    setError(null);
    if (fresh.length > 0) onNewPagesRef.current(fresh);
  }, []);

  const run = useCallback(
    async (work: () => Promise<LiveSnapshot>) => {
      setBusy(true);
      try {
        accept(await work());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'request failed');
      } finally {
        setBusy(false);
      }
    },
    [accept],
  );

  const id = snapshot?.id;
  const done = snapshot?.done ?? true;
  useEffect(() => {
    if (!id || done) return;
    let cancelled = false;
    const timer = setInterval(() => {
      api.getShift(id).then(
        (next) => {
          if (!cancelled) accept(next);
        },
        (err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : 'request failed');
        },
      );
    }, pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, id, done, pollMs, accept]);

  return {
    snapshot,
    error,
    busy,
    start: (settings) => {
      seenPages.current = new Set();
      return run(() => api.startShift(settings));
    },
    acknowledge: (incidentId) =>
      id ? run(() => api.acknowledge(id, incidentId)) : Promise.resolve(),
    resolve: (incidentId) => (id ? run(() => api.resolve(id, incidentId)) : Promise.resolve()),
    fastForward: (minutes) => (id ? run(() => api.fastForward(id, minutes)) : Promise.resolve()),
  };
}
