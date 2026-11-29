import {
  TelemetryEventSchema,
  type DeployEvent,
  type Detection,
  type Service,
  type TelemetryEvent,
} from '../domain/types.js';
import { MINUTE, minuteBucket } from '../util/clock.js';
import { EvidenceStore } from '../evidence/store.js';
import { THRESHOLDS, evaluate, type BucketSummary } from './rules.js';

export type IngestResult = 'accepted' | 'duplicate' | 'late' | 'invalid';

export interface PipelineStats {
  accepted: number;
  duplicates: number;
  late: number;
  invalid: number;
  bucketsClosed: number;
}

interface ServiceState {
  open: Map<number, TelemetryEvent[]>;
  /** Start of the next bucket to close. Undefined until the first event arrives. */
  nextToClose?: number;
  history: BucketSummary[];
  deploys: DeployEvent[];
}

const HISTORY_LIMIT = 32;

/**
 * Buffers telemetry into one-minute buckets per service and only evaluates a
 * bucket once the clock has passed its end plus the allowed lateness. Because
 * a bucket is judged on the set of events it holds, the arrival order and any
 * duplicate deliveries inside the lateness window cannot change the outcome.
 */
export class DetectionPipeline {
  private readonly seen = new Set<string>();
  private readonly services = new Map<Service, ServiceState>();
  readonly stats: PipelineStats = {
    accepted: 0,
    duplicates: 0,
    late: 0,
    invalid: 0,
    bucketsClosed: 0,
  };

  /** Accepted events by id, for explanations that cite what the detectors saw. */
  readonly evidence: EvidenceStore;

  constructor(
    private readonly latenessMs = 2 * MINUTE,
    evidenceLimit = 20_000,
  ) {
    this.evidence = new EvidenceStore(evidenceLimit);
  }

  ingest(raw: unknown): IngestResult {
    const parsed = TelemetryEventSchema.safeParse(raw);
    if (!parsed.success) {
      this.stats.invalid++;
      return 'invalid';
    }
    const event = parsed.data;
    if (this.seen.has(event.id)) {
      this.stats.duplicates++;
      return 'duplicate';
    }
    const state = this.stateFor(event.service);
    const bucket = minuteBucket(event.ts);
    if (state.nextToClose !== undefined && bucket < state.nextToClose && state.history.length > 0) {
      this.stats.late++;
      return 'late';
    }
    this.seen.add(event.id);
    this.evidence.add(event);
    const list = state.open.get(bucket);
    if (list) list.push(event);
    else state.open.set(bucket, [event]);
    if (state.nextToClose === undefined || bucket < state.nextToClose) state.nextToClose = bucket;
    this.stats.accepted++;
    return 'accepted';
  }

  /** Close every bucket whose end plus lateness is at or before `now`, oldest first. */
  close(now: number): Detection[] {
    const out: Detection[] = [];
    const services = [...this.services.keys()].sort();
    for (const service of services) {
      const state = this.stateFor(service);
      let start = state.nextToClose;
      if (start === undefined) continue;
      while (start + MINUTE + this.latenessMs <= now) {
        const events = state.open.get(start) ?? [];
        state.open.delete(start);
        const summary = summarise(service, start, events);
        state.deploys.push(...summary.deploys);
        const keepAfter = start - THRESHOLDS.deployLookbackMs - MINUTE;
        state.deploys = state.deploys.filter((d) => d.ts >= keepAfter);
        state.history.push(summary);
        if (state.history.length > HISTORY_LIMIT) state.history.shift();
        this.stats.bucketsClosed++;
        out.push(...evaluate(state.history, state.deploys));
        start += MINUTE;
        state.nextToClose = start;
      }
    }
    return out;
  }

  private stateFor(service: Service): ServiceState {
    let s = this.services.get(service);
    if (!s) {
      s = { open: new Map(), history: [], deploys: [] };
      this.services.set(service, s);
    }
    return s;
  }
}

function summarise(service: Service, start: number, events: TelemetryEvent[]): BucketSummary {
  // Sort by id so ties resolve the same way whatever order events arrived in.
  const sorted = [...events].sort((a, b) => a.id.localeCompare(b.id));
  const summary: BucketSummary = { service, start, logs: [], deploys: [] };
  for (const e of sorted) {
    if (e.kind === 'log') summary.logs.push(e);
    else if (e.kind === 'deploy') summary.deploys.push(e);
    else {
      const key =
        e.name === 'latency_p95_ms'
          ? 'latency'
          : e.name === 'error_rate'
            ? 'errorRate'
            : 'queueDepth';
      const prev = summary[key];
      if (!prev || e.value > prev.value) summary[key] = { value: e.value, id: e.id };
    }
  }
  return summary;
}
