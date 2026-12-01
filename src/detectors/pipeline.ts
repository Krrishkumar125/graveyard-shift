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

/**
 * `late_deploy` means a deploy record arrived after its minute was judged. It
 * is kept as evidence and handed out by `takeLateDeploys` so an open error
 * burst can be linked back to it.
 */
export type IngestResult = 'accepted' | 'duplicate' | 'late' | 'late_deploy' | 'invalid';

export interface PipelineStats {
  accepted: number;
  duplicates: number;
  late: number;
  lateDeploys: number;
  invalid: number;
  bucketsClosed: number;
}

interface ServiceState {
  open: Map<number, TelemetryEvent[]>;
  /** Start of the next bucket to close. Undefined until the first event arrives. */
  nextToClose?: number;
  history: BucketSummary[];
  deploys: DeployEvent[];
  /** Event ids seen per minute bucket, so old ids can be forgotten by time. */
  seen: Map<number, Set<string>>;
}

const HISTORY_LIMIT = 32;

/**
 * How far before the next bucket to close a deploy record can be and still be
 * useful: the deploy lookback plus the error window that follows it.
 */
const LATE_DEPLOY_HORIZON_MS = THRESHOLDS.deployLookbackMs + THRESHOLDS.errorConsecutive * MINUTE;

export interface PipelineOptions {
  /** How long after a bucket ends its events still count. */
  latenessMs?: number;
  /** Most accepted events kept as evidence. */
  evidenceLimit?: number;
  /**
   * How long event ids are remembered for dedupe, measured on event time back
   * from the next bucket to close. Never shorter than the window in which an
   * event can still be accepted, so dedupe stays exact while memory stays bounded.
   */
  dedupeWindowMs?: number;
}

/**
 * Buffers telemetry into one-minute buckets per service and only evaluates a
 * bucket once the clock has passed its end plus the allowed lateness. Because
 * a bucket is judged on the set of events it holds, the arrival order and any
 * duplicate deliveries inside the lateness window cannot change the outcome.
 */
export class DetectionPipeline {
  private readonly services = new Map<Service, ServiceState>();
  private lateDeploys: DeployEvent[] = [];
  private readonly latenessMs: number;
  readonly dedupeWindowMs: number;
  readonly stats: PipelineStats = {
    accepted: 0,
    duplicates: 0,
    late: 0,
    lateDeploys: 0,
    invalid: 0,
    bucketsClosed: 0,
  };

  /** Accepted events by id, for explanations that cite what the detectors saw. */
  readonly evidence: EvidenceStore;

  constructor(opts: PipelineOptions = {}) {
    this.latenessMs = opts.latenessMs ?? 2 * MINUTE;
    this.evidence = new EvidenceStore(opts.evidenceLimit ?? 20_000);
    const floor = LATE_DEPLOY_HORIZON_MS + this.latenessMs + MINUTE;
    this.dedupeWindowMs = Math.max(opts.dedupeWindowMs ?? 30 * MINUTE, floor);
  }

  /** Event ids currently held for dedupe, across all services. */
  get dedupeSize(): number {
    let n = 0;
    for (const state of this.services.values()) {
      for (const ids of state.seen.values()) n += ids.size;
    }
    return n;
  }

  /** Deploy records that arrived late since the last call, oldest event first. */
  takeLateDeploys(): DeployEvent[] {
    const out = this.lateDeploys.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
    this.lateDeploys = [];
    return out;
  }

  ingest(raw: unknown): IngestResult {
    const parsed = TelemetryEventSchema.safeParse(raw);
    if (!parsed.success) {
      this.stats.invalid++;
      return 'invalid';
    }
    const event = parsed.data;
    const state = this.stateFor(event.service);
    const bucket = minuteBucket(event.ts);
    if (hasSeen(state, event.id)) {
      this.stats.duplicates++;
      return 'duplicate';
    }
    if (state.nextToClose !== undefined && bucket < state.nextToClose && state.history.length > 0) {
      if (event.kind === 'deploy' && event.ts >= state.nextToClose - LATE_DEPLOY_HORIZON_MS) {
        markSeen(state, bucket, event.id);
        this.evidence.add(event);
        state.deploys.push(event);
        this.lateDeploys.push(event);
        this.stats.lateDeploys++;
        return 'late_deploy';
      }
      this.stats.late++;
      return 'late';
    }
    markSeen(state, bucket, event.id);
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
      this.forget(state, start);
    }
    return out;
  }

  /** Drop dedupe ids for buckets that can no longer be accepted. */
  private forget(state: ServiceState, nextToClose: number): void {
    const cutoff = nextToClose - this.dedupeWindowMs;
    for (const bucket of state.seen.keys()) {
      if (bucket < cutoff) state.seen.delete(bucket);
    }
  }

  private stateFor(service: Service): ServiceState {
    let s = this.services.get(service);
    if (!s) {
      s = { open: new Map(), history: [], deploys: [], seen: new Map() };
      this.services.set(service, s);
    }
    return s;
  }
}

function hasSeen(state: ServiceState, id: string): boolean {
  for (const ids of state.seen.values()) if (ids.has(id)) return true;
  return false;
}

function markSeen(state: ServiceState, bucket: number, id: string): void {
  const ids = state.seen.get(bucket);
  if (ids) ids.add(id);
  else state.seen.set(bucket, new Set([id]));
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
