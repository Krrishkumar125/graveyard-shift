import type { Detection, Severity } from '../domain/types.js';

/**
 * Severity comes from these rules and nothing else. The explainer added later
 * may describe an incident but is never allowed to change this value.
 */
export function severityFor(d: Pick<Detection, 'kind' | 'peak'>): Severity {
  switch (d.kind) {
    case 'bad_deploy':
      return 'P1';
    case 'error_burst':
      return d.peak >= 0.2 ? 'P1' : 'P2';
    case 'latency_spike':
      return d.peak >= 1200 ? 'P2' : 'P3';
    case 'queue_backlog':
      return d.peak >= 500 ? 'P2' : 'P3';
  }
}
