import { DetectionPipeline, type IngestResult } from '../detectors/pipeline.js';
import { THRESHOLDS } from '../detectors/rules.js';
import { describeEvent } from '../evidence/store.js';
import type { Incident, IncidentKind, TelemetryEvent } from '../domain/types.js';
import { GroundedExplainer } from '../explainer/grounded.js';
import type { Explanation } from '../explainer/schema.js';
import { DEFAULT_START_TS, generate } from '../generator/generate.js';
import { SCENARIOS, type ScenarioKind } from '../generator/scenarios.js';
import { IncidentStore } from '../incidents/store.js';
import { EscalationEngine, policyWithStep, type EscalationPolicy } from '../paging/escalation.js';
import { DEFAULT_RETRY, MemoryDeliveryQueue, type RetryPolicy } from '../paging/memory-queue.js';
import { FlakyNotifier, PagerInbox, failFirst, type InboxEntry } from '../paging/notifiers.js';
import type { DeadLetter, PageRequest } from '../paging/types.js';
import { MINUTE, ManualClock } from '../util/clock.js';
import { createRng, shuffled } from '../util/random.js';

export interface TransportChaos {
  /** Seed for the delivery order and delays. */
  seed: number;
  /** Chance, 0 to 1, that an event is delivered a second time. */
  duplicateRate: number;
  /** Each delivery is delayed by up to this many ms after the event time. */
  maxDelayMs: number;
}

export interface ShiftOptions {
  scenario: ScenarioKind;
  seed: number;
  id?: string;
  chaos?: TransportChaos;
  /** Deliver the whole stream again this many times after it ends. */
  replays?: number;
  /** Simulated responder acknowledges this many minutes after the first page reaches the inbox. */
  ackAfterMin?: number;
  /** Simulated responder resolves this many minutes after the first page reaches the inbox. */
  resolveAfterMin?: number;
  /** The first N delivery attempts of every page fail. */
  carrierFailures?: number;
  /** Logging outage: no log lines are generated. */
  dropLogs?: boolean;
  /** For bad_deploy: minutes between the deploy and the fault. */
  deployLeadMin?: number;
  /** Extra transport delay for deploy records only, to model a slow deploy feed. */
  deployDelayMs?: number;
  retry?: RetryPolicy;
  policy?: EscalationPolicy;
  latenessMs?: number;
  tickMs?: number;
  explainer?: GroundedExplainer;
  /** Called after every state change, for persistence and live updates. */
  onChange?: (change: ShiftChange) => void;
}

export type TimelineEntry =
  | {
      ts: number;
      type: 'opened';
      incidentId: string;
      kind: IncidentKind;
      severity: Incident['severity'];
    }
  | {
      ts: number;
      type: 'explained';
      incidentId: string;
      status: Explanation['status'];
      source: Explanation['source'];
    }
  | {
      ts: number;
      type: 'paged';
      incidentId: string;
      pageId: string;
      level: number;
      code: string;
      responder: string;
    }
  | {
      ts: number;
      type: 'relinked';
      incidentId: string;
      from: IncidentKind;
      kind: IncidentKind;
      severity: Incident['severity'];
      deployId: string;
    }
  | { ts: number; type: 'delivered'; incidentId: string; pageId: string; code: string }
  | { ts: number; type: 'dead_letter'; incidentId: string; pageId: string; code: string }
  | { ts: number; type: 'acknowledged' | 'resolved'; incidentId: string; by: 'responder' | 'user' };

export type ShiftChange =
  | { type: 'incident'; incident: IncidentView }
  | { type: 'page'; entry: InboxEntry }
  | { type: 'timeline'; entry: TimelineEntry };

export type IncidentView = Incident & { explanation?: Explanation; explainedAt?: number };

export interface ShiftStats {
  eventsGenerated: number;
  deliveries: number;
  eventsAccepted: number;
  duplicateEventsDropped: number;
  lateEvents: number;
  /** Deploy records that arrived after their minute was judged. */
  lateDeploys: number;
  /** Incidents whose kind changed because a late deploy record was linked back. */
  incidentsRelinked: number;
  invalidEvents: number;
  incidentsOpened: number;
  detectionsSuppressed: number;
  pagesQueued: number;
  duplicatePagesBlocked: number;
  pagesDelivered: number;
  deliveryRetries: number;
  deadLettered: number;
  inboxPages: number;
  explanations: number;
  explanationsUnknown: number;
  explainCostUsd: number;
}

/** One delivery as the pipeline saw it, for the storm feed in the UI. */
export interface FeedLine {
  /** Arrival time (simulated). */
  at: number;
  eventId: string;
  service: string;
  text: string;
  verdict: IngestResult;
}

export interface FeedView {
  /** Deliveries handed to the pipeline so far. */
  received: number;
  /** Deliveries planned for the whole shift. */
  total: number;
  /** The most recent deliveries, oldest first, at most `FEED_LIMIT`. */
  recent: FeedLine[];
}

export type EscalationStepState = 'sent' | 'waiting' | 'cancelled';

export interface EscalationView {
  incidentId: string;
  steps: { level: number; responder: string; scheduledAt: number; state: EscalationStepState }[];
}

export const FEED_LIMIT = 40;

export interface EvidenceLine {
  id: string;
  ts: number;
  text: string;
}

export interface ShiftSnapshot {
  id: string;
  scenario: ScenarioKind;
  seed: number;
  expected: IncidentKind | null;
  /** Ground truth: when the injected fault started. Null for a quiet night. */
  faultStartedAt: number | null;
  startedAt: number;
  endsAt: number;
  now: number;
  done: boolean;
  incidents: IncidentView[];
  inbox: InboxEntry[];
  deadLetters: DeadLetter[];
  timeline: TimelineEntry[];
  stats: ShiftStats;
  feed: FeedView;
  escalations: EscalationView[];
}

interface Delivery {
  at: number;
  event: TelemetryEvent;
}

const DEFAULT_LATENESS = 2 * MINUTE;

/**
 * One night on call. Owns the whole chain (transport, detectors, incidents,
 * explainer, escalation, delivery) on a manual clock. The batch simulator, the
 * eval suite and the live API all drive the same class.
 */
export class Shift {
  readonly id: string;
  readonly startedAt = DEFAULT_START_TS;
  readonly endsAt: number;
  private readonly clock = new ManualClock(DEFAULT_START_TS);
  private readonly tickMs: number;
  private readonly events: TelemetryEvent[];
  private readonly deliveries: Delivery[];
  private readonly pipeline: DetectionPipeline;
  private readonly store = new IncidentStore();
  private readonly engine: EscalationEngine;
  private readonly inbox: PagerInbox;
  private readonly queue: MemoryDeliveryQueue;
  private readonly explainer: GroundedExplainer;
  private readonly explanations = new Map<string, { explanation: Explanation; at: number }>();
  private readonly firstPagedAt = new Map<string, number>();
  private readonly deliveredPages = new Set<string>();
  private readonly timeline: TimelineEntry[] = [];
  private readonly deadSeen = new Set<string>();
  private cursor = 0;
  private readonly recentFeed: FeedLine[] = [];
  private lastTick: number | undefined;
  private busy: Promise<void> = Promise.resolve();

  constructor(private readonly opts: ShiftOptions) {
    this.id = opts.id ?? `sim-${opts.scenario}-${opts.seed}`;
    const spec = SCENARIOS[opts.scenario];
    const latenessMs = opts.latenessMs ?? DEFAULT_LATENESS;
    const policy = opts.policy ?? policyWithStep(5);
    const retry = opts.retry ?? DEFAULT_RETRY;
    this.tickMs = opts.tickMs ?? 15_000;

    const genOpts: Parameters<typeof generate>[0] = {
      scenario: opts.scenario,
      seed: opts.seed,
      startTs: this.startedAt,
    };
    if (opts.dropLogs) genOpts.dropLogs = true;
    if (opts.deployLeadMin !== undefined) genOpts.deployLeadMin = opts.deployLeadMin;
    this.events = generate(genOpts);

    const streamEnd = this.startedAt + spec.durationMin * MINUTE;
    this.deliveries = planDeliveries(
      this.events,
      opts.chaos,
      opts.replays ?? 0,
      streamEnd + latenessMs + 2 * MINUTE,
      opts.deployDelayMs ?? 0,
    );

    this.pipeline = new DetectionPipeline({ latenessMs });
    this.engine = new EscalationEngine(policy);
    this.inbox = new PagerInbox(() => this.clock.now());
    const notifier = new FlakyNotifier(this.inbox, failFirst(opts.carrierFailures ?? 0));
    this.queue = new MemoryDeliveryQueue(notifier, this.clock, retry);
    this.explainer = opts.explainer ?? new GroundedExplainer();

    const lastLevel = Math.max(...policy.levelDelaysMin);
    const retryTail = Array.from(
      { length: retry.maxAttempts },
      (_, i) => retry.baseDelayMs * 2 ** i,
    ).reduce((a, b) => a + b, 0);
    const lastDelivery = this.deliveries.at(-1)?.at ?? streamEnd;
    this.endsAt =
      Math.max(streamEnd, lastDelivery) +
      latenessMs +
      2 * MINUTE +
      lastLevel * MINUTE +
      retryTail +
      this.tickMs;
  }

  get now(): number {
    return this.clock.now();
  }

  get done(): boolean {
    return this.lastTick !== undefined && this.lastTick >= this.endsAt;
  }

  /** Step the clock in fixed ticks up to `target`, never past the end of the shift. */
  advanceTo(target: number): Promise<void> {
    return this.serial(async () => {
      const stop = Math.min(target, this.endsAt);
      let next = this.lastTick === undefined ? this.startedAt : this.lastTick + this.tickMs;
      while (next <= stop) {
        await this.tick(next);
        next += this.tickMs;
      }
    });
  }

  /** Run the whole night. */
  runToEnd(): Promise<void> {
    return this.advanceTo(this.endsAt);
  }

  acknowledge(incidentId: string, by: 'responder' | 'user' = 'user'): Promise<IncidentView> {
    return this.serial(() => Promise.resolve(this.ack(incidentId, by)));
  }

  resolve(incidentId: string, by: 'responder' | 'user' = 'user'): Promise<IncidentView> {
    return this.serial(() => Promise.resolve(this.close(incidentId, by)));
  }

  /** Readable lines for the given event ids, for showing what an explanation cites. */
  evidenceLines(ids: readonly string[]): EvidenceLine[] {
    return this.pipeline.evidence
      .pick(ids)
      .map((e) => ({ id: e.id, ts: e.ts, text: describeEvent(e) }));
  }

  snapshot(): ShiftSnapshot {
    const spec = SCENARIOS[this.opts.scenario];
    return {
      id: this.id,
      scenario: this.opts.scenario,
      seed: this.opts.seed,
      expected: spec.expected,
      faultStartedAt: spec.expected ? this.startedAt + spec.onsetMin * MINUTE : null,
      startedAt: this.startedAt,
      endsAt: this.endsAt,
      now: this.clock.now(),
      done: this.done,
      incidents: this.store.list().map((i) => this.view(i)),
      inbox: this.inbox.list(),
      deadLetters: [...this.queue.deadLetters],
      timeline: [...this.timeline],
      stats: this.stats(),
      feed: { received: this.cursor, total: this.deliveries.length, recent: [...this.recentFeed] },
      escalations: this.store.list().flatMap((i) => this.escalationView(i.id)),
    };
  }

  private async tick(now: number): Promise<void> {
    this.clock.set(now);
    this.lastTick = now;
    while (
      this.cursor < this.deliveries.length &&
      (this.deliveries[this.cursor]?.at ?? Infinity) <= now
    ) {
      const delivery = this.deliveries[this.cursor];
      this.cursor++;
      if (!delivery) continue;
      const verdict = this.pipeline.ingest(delivery.event);
      this.recentFeed.push({
        at: delivery.at,
        eventId: delivery.event.id,
        service: delivery.event.service,
        text: describeEvent(delivery.event),
        verdict,
      });
      if (this.recentFeed.length > FEED_LIMIT) this.recentFeed.shift();
    }

    // A deploy record that came in after its minute was judged may explain an
    // error burst that is already open. Link it before new detections close,
    // so the next bucket's bad deploy detection folds into the same incident.
    for (const deploy of this.pipeline.takeLateDeploys()) {
      const incident = this.store.linkLateDeploy(deploy, THRESHOLDS.deployLookbackMs, now);
      if (!incident?.relinked) continue;
      this.engine.refresh(incident);
      this.push({
        ts: now,
        type: 'relinked',
        incidentId: incident.id,
        from: incident.relinked.from,
        kind: incident.kind,
        severity: incident.severity,
        deployId: incident.relinked.deployId,
      });
      await this.explain(incident, now);
      this.emitIncident(incident);
    }

    for (const detection of this.pipeline.close(now)) {
      const outcome = this.store.record(detection, now);
      if (outcome.type === 'opened') {
        const incident = outcome.incident;
        this.engine.start(incident);
        this.push({
          ts: now,
          type: 'opened',
          incidentId: incident.id,
          kind: incident.kind,
          severity: incident.severity,
        });
        await this.explain(incident, now);
      }
      this.emitIncident(outcome.incident);
    }

    // The simulated responder only reacts to a page that reached the inbox.
    for (const incident of this.store.list()) {
      const pagedAt = this.firstPagedAt.get(incident.id);
      if (pagedAt === undefined || incident.status === 'resolved') continue;
      if (
        this.opts.resolveAfterMin !== undefined &&
        now >= pagedAt + this.opts.resolveAfterMin * MINUTE
      ) {
        this.close(incident.id, 'responder');
      } else if (
        this.opts.ackAfterMin !== undefined &&
        incident.status === 'open' &&
        now >= pagedAt + this.opts.ackAfterMin * MINUTE
      ) {
        this.ack(incident.id, 'responder');
      }
    }

    for (const page of this.engine.due(now)) {
      if ((await this.queue.enqueue(page)) === 'queued') this.recordPaged(page, now);
    }

    const before = this.inbox.size;
    await this.queue.drain();
    if (this.inbox.size !== before) {
      for (const entry of this.inbox.list()) {
        if (this.deliveredPages.has(entry.page.pageId)) continue;
        this.deliveredPages.add(entry.page.pageId);
        if (!this.firstPagedAt.has(entry.page.incidentId))
          this.firstPagedAt.set(entry.page.incidentId, entry.receivedAt);
        this.push({
          ts: entry.receivedAt,
          type: 'delivered',
          incidentId: entry.page.incidentId,
          pageId: entry.page.pageId,
          code: entry.page.code,
        });
        this.opts.onChange?.({ type: 'page', entry });
      }
    }
    for (const dead of this.queue.deadLetters) {
      if (this.deadSeen.has(dead.page.pageId)) continue;
      this.deadSeen.add(dead.page.pageId);
      this.push({
        ts: dead.failedAt,
        type: 'dead_letter',
        incidentId: dead.page.incidentId,
        pageId: dead.page.pageId,
        code: dead.page.code,
      });
    }
  }

  private async explain(incident: Incident, now: number): Promise<void> {
    // The explainer gets a frozen copy: it can read the incident, never change it.
    const explanation = await this.explainer.explain({
      incident: Object.freeze({
        ...incident,
        evidenceIds: Object.freeze([...incident.evidenceIds]) as string[],
        ...(incident.relinked ? { relinked: Object.freeze({ ...incident.relinked }) } : {}),
      }),
      evidence: this.pipeline.evidence.pick(incident.evidenceIds),
      now,
    });
    this.explanations.set(incident.id, { explanation, at: now });
    this.push({
      ts: now,
      type: 'explained',
      incidentId: incident.id,
      status: explanation.status,
      source: explanation.source,
    });
  }

  private ack(incidentId: string, by: 'responder' | 'user'): IncidentView {
    const before = this.store.get(incidentId)?.status;
    const incident = this.store.acknowledge(incidentId, this.clock.now());
    if (before === 'open') {
      this.engine.stop(incidentId);
      this.push({ ts: this.clock.now(), type: 'acknowledged', incidentId, by });
      this.emitIncident(incident);
    }
    return this.view(incident);
  }

  private close(incidentId: string, by: 'responder' | 'user'): IncidentView {
    const before = this.store.get(incidentId)?.status;
    const incident = this.store.resolve(incidentId, this.clock.now());
    if (before !== 'resolved') {
      this.engine.stop(incidentId);
      this.push({ ts: this.clock.now(), type: 'resolved', incidentId, by });
      this.emitIncident(incident);
    }
    return this.view(incident);
  }

  private recordPaged(page: PageRequest, now: number): void {
    this.push({
      ts: now,
      type: 'paged',
      incidentId: page.incidentId,
      pageId: page.pageId,
      level: page.level,
      code: page.code,
      responder: page.responder.name,
    });
  }

  private push(entry: TimelineEntry): void {
    this.timeline.push(entry);
    this.opts.onChange?.({ type: 'timeline', entry });
  }

  private emitIncident(incident: Incident): void {
    this.opts.onChange?.({ type: 'incident', incident: this.view(incident) });
  }

  private escalationView(incidentId: string): EscalationView[] {
    const plan = this.engine.plan(incidentId);
    if (!plan) return [];
    return [
      {
        incidentId,
        steps: plan.pages.map((p, i) => ({
          level: p.level,
          responder: p.responder.name,
          scheduledAt: p.scheduledAt,
          state: i < plan.sent ? 'sent' : plan.stopped ? 'cancelled' : 'waiting',
        })),
      },
    ];
  }

  private view(incident: Incident): IncidentView {
    const e = this.explanations.get(incident.id);
    const copy: IncidentView = { ...incident, evidenceIds: [...incident.evidenceIds] };
    if (e) {
      copy.explanation = e.explanation;
      copy.explainedAt = e.at;
    }
    return copy;
  }

  private stats(): ShiftStats {
    const ex = [...this.explanations.values()].map((e) => e.explanation);
    return {
      eventsGenerated: this.events.length,
      deliveries: this.deliveries.length,
      eventsAccepted: this.pipeline.stats.accepted,
      duplicateEventsDropped: this.pipeline.stats.duplicates,
      lateEvents: this.pipeline.stats.late,
      lateDeploys: this.pipeline.stats.lateDeploys,
      incidentsRelinked: this.store.stats.relinked,
      invalidEvents: this.pipeline.stats.invalid,
      incidentsOpened: this.store.stats.opened,
      detectionsSuppressed: this.store.stats.suppressed,
      pagesQueued: this.queue.stats.enqueued,
      duplicatePagesBlocked: this.queue.stats.duplicateEnqueues,
      pagesDelivered: this.queue.stats.delivered,
      deliveryRetries: this.queue.stats.retries,
      deadLettered: this.queue.stats.deadLettered,
      inboxPages: this.inbox.size,
      explanations: ex.length,
      explanationsUnknown: ex.filter((e) => e.status === 'unknown').length,
      explainCostUsd: ex.reduce((sum, e) => sum + e.costUsd, 0),
    };
  }

  /** Run state changing work one at a time, so API calls and ticks never interleave. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.busy.then(work);
    this.busy = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

function planDeliveries(
  events: TelemetryEvent[],
  chaos: TransportChaos | undefined,
  replays: number,
  replayStart: number,
  deployDelayMs: number,
): Delivery[] {
  const out: Delivery[] = [];
  const lag = (e: TelemetryEvent): number => (e.kind === 'deploy' ? deployDelayMs : 0);
  if (!chaos) {
    for (const event of events) out.push({ at: event.ts + lag(event), event });
  } else {
    const rng = createRng(chaos.seed);
    for (const event of shuffled(events, rng)) {
      out.push({ at: event.ts + lag(event) + Math.floor(rng.next() * chaos.maxDelayMs), event });
      if (rng.next() < chaos.duplicateRate) {
        out.push({ at: event.ts + lag(event) + Math.floor(rng.next() * chaos.maxDelayMs), event });
      }
    }
  }
  for (let r = 0; r < replays; r++) {
    for (const event of events) out.push({ at: replayStart + r * MINUTE, event });
  }
  // Stable sort keeps the shuffled order for deliveries that land on the same ms.
  return out.sort((a, b) => a.at - b.at);
}
