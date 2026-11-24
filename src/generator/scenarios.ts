import type { IncidentKind, Service } from '../domain/types.js';

export const SCENARIO_KINDS = [
  'baseline',
  'latency_spike',
  'error_burst',
  'queue_backlog',
  'bad_deploy',
] as const;
export type ScenarioKind = (typeof SCENARIO_KINDS)[number];

export interface ScenarioSpec {
  kind: ScenarioKind;
  service: Service;
  /** Minutes of telemetry to generate. */
  durationMin: number;
  /** Minute offset where the fault starts. Ignored for the baseline. */
  onsetMin: number;
  /** How long the fault lasts, in minutes. */
  faultMin: number;
  /** The incident kind the detectors should open, or null for a quiet run. */
  expected: IncidentKind | null;
  summary: string;
}

const DEFAULTS = { durationMin: 40, onsetMin: 12, faultMin: 14 } as const;

export const SCENARIOS: Record<ScenarioKind, ScenarioSpec> = {
  baseline: {
    kind: 'baseline',
    service: 'search',
    ...DEFAULTS,
    expected: null,
    summary: 'A quiet night. Normal noise only, nothing should page.',
  },
  latency_spike: {
    kind: 'latency_spike',
    service: 'search',
    ...DEFAULTS,
    expected: 'latency_spike',
    summary: 'p95 latency on search climbs past a second while errors stay flat.',
  },
  error_burst: {
    kind: 'error_burst',
    service: 'checkout',
    ...DEFAULTS,
    expected: 'error_burst',
    summary: 'checkout starts returning 503s from its payment route with no deploy in sight.',
  },
  queue_backlog: {
    kind: 'queue_backlog',
    service: 'mailroom',
    ...DEFAULTS,
    expected: 'queue_backlog',
    summary: 'mailroom workers stall and the job queue grows every minute.',
  },
  bad_deploy: {
    kind: 'bad_deploy',
    service: 'ledger',
    ...DEFAULTS,
    expected: 'bad_deploy',
    summary: 'A ledger deploy goes out and 500s follow a minute later.',
  },
};
