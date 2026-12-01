import { z } from 'zod';

/** Synthetic services used by the generator. None of these are real systems. */
export const SERVICES = ['checkout', 'search', 'ledger', 'mailroom'] as const;
export const ServiceSchema = z.enum(SERVICES);
export type Service = z.infer<typeof ServiceSchema>;

export const METRIC_NAMES = ['latency_p95_ms', 'error_rate', 'queue_depth'] as const;
export const MetricNameSchema = z.enum(METRIC_NAMES);
export type MetricName = z.infer<typeof MetricNameSchema>;

const base = {
  id: z.string().min(1),
  service: ServiceSchema,
  /** Event time in epoch milliseconds. */
  ts: z.number().int().nonnegative(),
};

export const MetricEventSchema = z.object({
  ...base,
  kind: z.literal('metric'),
  name: MetricNameSchema,
  value: z.number(),
});

export const LogEventSchema = z.object({
  ...base,
  kind: z.literal('log'),
  level: z.enum(['info', 'warn', 'error']),
  status: z.number().int().min(100).max(599).optional(),
  route: z.string(),
  message: z.string(),
  deployId: z.string().optional(),
});

export const DeployEventSchema = z.object({
  ...base,
  kind: z.literal('deploy'),
  deployId: z.string().min(1),
  version: z.string().min(1),
});

export const TelemetryEventSchema = z.discriminatedUnion('kind', [
  MetricEventSchema,
  LogEventSchema,
  DeployEventSchema,
]);

export type MetricEvent = z.infer<typeof MetricEventSchema>;
export type LogEvent = z.infer<typeof LogEventSchema>;
export type DeployEvent = z.infer<typeof DeployEventSchema>;
export type TelemetryEvent = z.infer<typeof TelemetryEventSchema>;

export const INCIDENT_KINDS = [
  'latency_spike',
  'error_burst',
  'queue_backlog',
  'bad_deploy',
] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

export type Severity = 'P1' | 'P2' | 'P3';

/** A single positive result from a detector for one closed minute bucket. */
export interface Detection {
  service: Service;
  kind: IncidentKind;
  /** Narrows the fingerprint, for example the deploy id behind a bad deploy. */
  scope: string;
  /** Start of the minute bucket that triggered, epoch ms. */
  bucketStart: number;
  /** Start of the first bucket in the window that triggered, epoch ms. */
  windowStart: number;
  /** The worst value seen in the triggering window, used by the severity rules. */
  peak: number;
  /** Ids of the events that support this detection. */
  evidenceIds: string[];
}

export type IncidentStatus = 'open' | 'acknowledged' | 'resolved';

export interface Incident {
  id: string;
  /** Sequence number used in the numeric pager code. */
  seq: number;
  fingerprint: string;
  service: Service;
  kind: IncidentKind;
  scope: string;
  severity: Severity;
  status: IncidentStatus;
  openedAt: number;
  /** Start of the first bucket in the window that opened this incident. */
  windowStart: number;
  acknowledgedAt?: number;
  resolvedAt?: number;
  peak: number;
  evidenceIds: string[];
  /** Detections that matched this open incident and were folded into it. */
  suppressedDetections: number;
  /** Set when a late deploy record changed the kind after the incident opened. */
  relinked?: { from: IncidentKind; deployId: string; at: number };
}
