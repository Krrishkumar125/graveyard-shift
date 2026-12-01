import type { Detection, Incident } from '../../src/domain/types.js';
import type { BucketSummary } from '../../src/detectors/rules.js';
import { MINUTE } from '../../src/util/clock.js';

export const T0 = Date.UTC(2026, 9, 31, 23, 0, 0);

export function bucket(
  i: number,
  values: Partial<Record<'latency' | 'errorRate' | 'queueDepth', number>>,
): BucketSummary {
  const b: BucketSummary = { service: 'search', start: T0 + i * MINUTE, logs: [], deploys: [] };
  if (values.latency !== undefined) b.latency = { value: values.latency, id: `lat-${i}` };
  if (values.errorRate !== undefined) b.errorRate = { value: values.errorRate, id: `err-${i}` };
  if (values.queueDepth !== undefined) b.queueDepth = { value: values.queueDepth, id: `q-${i}` };
  return b;
}

export function detection(overrides: Partial<Detection> = {}): Detection {
  return {
    service: 'checkout',
    kind: 'error_burst',
    scope: 'open',
    bucketStart: T0,
    windowStart: T0,
    peak: 0.3,
    evidenceIds: ['e1'],
    ...overrides,
  };
}

export function incident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: 'inc-test-1',
    seq: 1,
    fingerprint: 'abc',
    service: 'checkout',
    kind: 'error_burst',
    scope: 'open',
    severity: 'P1',
    status: 'open',
    openedAt: T0,
    windowStart: T0,
    peak: 0.3,
    evidenceIds: [],
    suppressedDetections: 0,
    ...overrides,
  };
}
