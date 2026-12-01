import type { DeployEvent, Detection, LogEvent, Service } from '../domain/types.js';
import { MINUTE } from '../util/clock.js';

/** Thresholds live in one place so the steering docs, tests and README agree. */
export const THRESHOLDS = {
  latencyP95Ms: 750,
  latencyConsecutive: 2,
  errorRate: 0.05,
  errorConsecutive: 2,
  queueDepth: 200,
  queueRisingBuckets: 3,
  deployLookbackMs: 15 * MINUTE,
} as const;

/** What one closed minute bucket looked like for one service. */
export interface BucketSummary {
  service: Service;
  start: number;
  latency?: { value: number; id: string };
  errorRate?: { value: number; id: string };
  queueDepth?: { value: number; id: string };
  logs: LogEvent[];
  deploys: DeployEvent[];
}

/**
 * Pure rules. Given the closed buckets for one service, oldest first, and the
 * deploys seen so far, decide what the newest bucket means. No model, no
 * randomness, so the same history always gives the same answer.
 */
export function evaluate(
  history: readonly BucketSummary[],
  deploys: readonly DeployEvent[],
): Detection[] {
  const current = history.at(-1);
  if (!current) return [];
  const out: Detection[] = [];

  const window = (n: number): BucketSummary[] | null => {
    if (history.length < n) return null;
    const slice = history.slice(-n);
    // Buckets must be back to back. A gap means we do not know, so do not fire.
    for (let i = 1; i < slice.length; i++) {
      const prev = slice[i - 1];
      const cur = slice[i];
      if (!prev || !cur || cur.start - prev.start !== MINUTE) return null;
    }
    return slice;
  };

  const logIds = (buckets: BucketSummary[], levels: LogEvent['level'][]): string[] =>
    buckets.flatMap((b) => b.logs.filter((l) => levels.includes(l.level)).map((l) => l.id));

  const lat = window(THRESHOLDS.latencyConsecutive);
  if (lat?.every((b) => (b.latency?.value ?? 0) > THRESHOLDS.latencyP95Ms)) {
    out.push({
      service: current.service,
      kind: 'latency_spike',
      scope: 'open',
      bucketStart: current.start,
      windowStart: lat[0]?.start ?? current.start,
      peak: Math.max(...lat.map((b) => b.latency?.value ?? 0)),
      evidenceIds: [
        ...lat.flatMap((b) => (b.latency ? [b.latency.id] : [])),
        ...logIds(lat, ['warn', 'error']),
      ],
    });
  }

  const err = window(THRESHOLDS.errorConsecutive);
  if (err?.every((b) => (b.errorRate?.value ?? 0) > THRESHOLDS.errorRate)) {
    const firstStart = err[0]?.start ?? current.start;
    const suspect = deploys
      .filter(
        (d) =>
          d.service === current.service &&
          d.ts <= current.start + MINUTE &&
          d.ts >= firstStart - THRESHOLDS.deployLookbackMs,
      )
      .sort((a, b) => b.ts - a.ts || a.deployId.localeCompare(b.deployId))[0];
    const evidenceIds = [
      ...err.flatMap((b) => (b.errorRate ? [b.errorRate.id] : [])),
      ...logIds(err, ['error']),
    ];
    out.push({
      service: current.service,
      kind: suspect ? 'bad_deploy' : 'error_burst',
      scope: suspect ? suspect.deployId : 'open',
      bucketStart: current.start,
      windowStart: firstStart,
      peak: Math.max(...err.map((b) => b.errorRate?.value ?? 0)),
      evidenceIds: suspect ? [suspect.id, ...evidenceIds] : evidenceIds,
    });
  }

  const q = window(THRESHOLDS.queueRisingBuckets);
  if (q) {
    const depths = q.map((b) => b.queueDepth?.value);
    const rising = depths.every((d, i) => {
      if (d === undefined) return false;
      if (i === 0) return true;
      const prev = depths[i - 1];
      return prev !== undefined && d > prev;
    });
    const last = depths.at(-1);
    if (rising && last !== undefined && last > THRESHOLDS.queueDepth) {
      out.push({
        service: current.service,
        kind: 'queue_backlog',
        scope: 'open',
        bucketStart: current.start,
        windowStart: q[0]?.start ?? current.start,
        peak: last,
        evidenceIds: [
          ...q.flatMap((b) => (b.queueDepth ? [b.queueDepth.id] : [])),
          ...logIds(q, ['warn']),
        ],
      });
    }
  }

  return out;
}
