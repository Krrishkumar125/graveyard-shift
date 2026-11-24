import type { IncidentKind, Service, Severity } from '../domain/types.js';

export interface Responder {
  id: string;
  /** Synthetic display name. Never a real person. */
  name: string;
  /** Pager cap code, the address a numeric pager listens on. Synthetic. */
  capCode: string;
}

/** One page to one person for one escalation level of one incident. */
export interface PageRequest {
  /** Idempotency key: the same incident and level always gives the same id. */
  pageId: string;
  incidentId: string;
  level: number;
  responder: Responder;
  code: string;
  /** Short alphanumeric line for the RSS or email beeper feed. */
  text: string;
  service: Service;
  kind: IncidentKind;
  severity: Severity;
  scheduledAt: number;
}

export interface Notifier {
  /** Must throw when delivery fails so the queue can retry. */
  deliver(page: PageRequest, attempt: number): Promise<void>;
}

export type EnqueueResult = 'queued' | 'duplicate';

export interface DeliveryStats {
  enqueued: number;
  duplicateEnqueues: number;
  delivered: number;
  retries: number;
  deadLettered: number;
}

export interface DeadLetter {
  page: PageRequest;
  attempts: number;
  lastError: string;
  failedAt: number;
}

export interface DeliveryQueue {
  enqueue(page: PageRequest): Promise<EnqueueResult>;
  readonly stats: DeliveryStats;
}
