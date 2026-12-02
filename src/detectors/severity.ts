import type { Detection, Severity } from '../domain/types.js';

/** Peaks at or above these raise the severity. Shared with the UI's "why it fired". */
export const SEVERITY_THRESHOLDS = {
  errorRateP1: 0.2,
  latencyP2Ms: 1200,
  queueDepthP2: 500,
} as const;

/**
 * Severity comes from these rules and nothing else. The explainer added later
 * may describe an incident but is never allowed to change this value.
 */
export function severityFor(d: Pick<Detection, 'kind' | 'peak'>): Severity {
  switch (d.kind) {
    case 'bad_deploy':
      return 'P1';
    case 'error_burst':
      return d.peak >= SEVERITY_THRESHOLDS.errorRateP1 ? 'P1' : 'P2';
    case 'latency_spike':
      return d.peak >= SEVERITY_THRESHOLDS.latencyP2Ms ? 'P2' : 'P3';
    case 'queue_backlog':
      return d.peak >= SEVERITY_THRESHOLDS.queueDepthP2 ? 'P2' : 'P3';
  }
}
