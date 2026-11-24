import { DetectionPipeline } from '../detectors/pipeline.js';
import type { Incident, IncidentKind, TelemetryEvent } from '../domain/types.js';
import { DEFAULT_START_TS, generate } from '../generator/generate.js';
import { SCENARIOS, type ScenarioKind } from '../generator/scenarios.js';
import { IncidentStore } from '../incidents/store.js';
import { EscalationEngine, policyWithStep, type EscalationPolicy } from '../paging/escalation.js';
import { DEFAULT_RETRY, MemoryDeliveryQueue, type RetryPolicy } from '../paging/memory-queue.js';
import { FlakyNotifier, PagerInbox, failFirst, type InboxEntry } from '../paging/notifiers.js';
import type { DeadLetter } from '../paging/types.js';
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

export interface SimulationOptions {
  scenario: ScenarioKind;
  seed: number;
  chaos?: TransportChaos;
  /** Deliver the whole stream again this many times after it ends. */
  replays?: number;
  /** Simulated responder acknowledges this many minutes after the first page reaches the inbox. */
  ackAfterMin?: number;
  /** Simulated responder resolves this many minutes after the first page reaches the inbox. */
  resolveAfterMin?: number;
  /** The first N delivery attempts of every page fail. */
  carrierFailures?: number;
  retry?: RetryPolicy;
  policy?: EscalationPolicy;
  latenessMs?: number;
  tickMs?: number;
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
      type: 'paged';
      incidentId: string;
      pageId: string;
      level: number;
      code: string;
      responder: string;
    }
  | { ts: number; type: 'acknowledged' | 'resolved'; incidentId: string };

export interface SimulationStats {
  eventsGenerated: number;
  deliveries: number;
  eventsAccepted: number;
  duplicateEventsDropped: number;
  lateEvents: number;
  invalidEvents: number;
  incidentsOpened: number;
  detectionsSuppressed: number;
  pagesQueued: number;
  duplicatePagesBlocked: number;
  pagesDelivered: number;
  deliveryRetries: number;
  deadLettered: number;
  inboxPages: number;
}

export interface SimulationResult {
  scenario: ScenarioKind;
  seed: number;
  expected: IncidentKind | null;
  incidents: Incident[];
  inbox: InboxEntry[];
  deadLetters: DeadLetter[];
  timeline: TimelineEntry[];
  stats: SimulationStats;
}

const DEFAULT_LATENESS = 2 * MINUTE;

/**
 * Runs one scenario end to end on a simulated clock: generator, transport
 * chaos, detectors, incident store, escalation and the delivery queue. The
 * result is fully determined by the options.
 */
export async function runSimulation(opts: SimulationOptions): Promise<SimulationResult> {
  const spec = SCENARIOS[opts.scenario];
  const latenessMs = opts.latenessMs ?? DEFAULT_LATENESS;
  const tickMs = opts.tickMs ?? 15_000;
  const policy = opts.policy ?? policyWithStep(5);
  const retry = opts.retry ?? DEFAULT_RETRY;
  const start = DEFAULT_START_TS;
  const clock = new ManualClock(start);

  const events = generate({ scenario: opts.scenario, seed: opts.seed, startTs: start });
  const streamEnd = start + spec.durationMin * MINUTE;
  const deliveries = planDeliveries(
    events,
    opts.chaos,
    opts.replays ?? 0,
    streamEnd + latenessMs + 2 * MINUTE,
  );

  const pipeline = new DetectionPipeline(latenessMs);
  const store = new IncidentStore();
  const engine = new EscalationEngine(policy);
  const inbox = new PagerInbox(() => clock.now());
  const notifier = new FlakyNotifier(inbox, failFirst(opts.carrierFailures ?? 0));
  const queue = new MemoryDeliveryQueue(notifier, clock, retry);
  const timeline: TimelineEntry[] = [];
  const firstPagedAt = new Map<string, number>();

  const lastLevel = Math.max(...policy.levelDelaysMin);
  const retryTail = Array.from(
    { length: retry.maxAttempts },
    (_, i) => retry.baseDelayMs * 2 ** i,
  ).reduce((a, b) => a + b, 0);
  const lastDelivery = deliveries.at(-1)?.at ?? streamEnd;
  const end =
    Math.max(streamEnd, lastDelivery) +
    latenessMs +
    2 * MINUTE +
    lastLevel * MINUTE +
    retryTail +
    tickMs;

  let cursor = 0;
  for (let now = start; now <= end; now += tickMs) {
    clock.set(now);
    while (cursor < deliveries.length && (deliveries[cursor]?.at ?? Infinity) <= now) {
      pipeline.ingest(deliveries[cursor]?.event);
      cursor++;
    }

    for (const detection of pipeline.close(now)) {
      const outcome = store.record(detection, now);
      if (outcome.type === 'opened') {
        engine.start(outcome.incident);
        const { id, kind, severity } = outcome.incident;
        timeline.push({ ts: now, type: 'opened', incidentId: id, kind, severity });
      }
    }

    // The simulated responder can only react to a page that reached the inbox.
    for (const incident of store.list()) {
      const pagedAt = firstPagedAt.get(incident.id);
      if (pagedAt === undefined || incident.status === 'resolved') continue;
      if (opts.resolveAfterMin !== undefined && now >= pagedAt + opts.resolveAfterMin * MINUTE) {
        store.resolve(incident.id, now);
        engine.stop(incident.id);
        timeline.push({ ts: now, type: 'resolved', incidentId: incident.id });
      } else if (
        opts.ackAfterMin !== undefined &&
        incident.status === 'open' &&
        now >= pagedAt + opts.ackAfterMin * MINUTE
      ) {
        store.acknowledge(incident.id, now);
        engine.stop(incident.id);
        timeline.push({ ts: now, type: 'acknowledged', incidentId: incident.id });
      }
    }

    for (const page of engine.due(now)) {
      const result = await queue.enqueue(page);
      if (result === 'queued') {
        timeline.push({
          ts: now,
          type: 'paged',
          incidentId: page.incidentId,
          pageId: page.pageId,
          level: page.level,
          code: page.code,
          responder: page.responder.name,
        });
      }
    }
    await queue.drain();
    for (const entry of inbox.list()) {
      if (!firstPagedAt.has(entry.page.incidentId))
        firstPagedAt.set(entry.page.incidentId, entry.receivedAt);
    }
  }

  return {
    scenario: opts.scenario,
    seed: opts.seed,
    expected: spec.expected,
    incidents: store.list(),
    inbox: inbox.list(),
    deadLetters: [...queue.deadLetters],
    timeline,
    stats: {
      eventsGenerated: events.length,
      deliveries: deliveries.length,
      eventsAccepted: pipeline.stats.accepted,
      duplicateEventsDropped: pipeline.stats.duplicates,
      lateEvents: pipeline.stats.late,
      invalidEvents: pipeline.stats.invalid,
      incidentsOpened: store.stats.opened,
      detectionsSuppressed: store.stats.suppressed,
      pagesQueued: queue.stats.enqueued,
      duplicatePagesBlocked: queue.stats.duplicateEnqueues,
      pagesDelivered: queue.stats.delivered,
      deliveryRetries: queue.stats.retries,
      deadLettered: queue.stats.deadLettered,
      inboxPages: inbox.size,
    },
  };
}

interface Delivery {
  at: number;
  event: TelemetryEvent;
}

function planDeliveries(
  events: TelemetryEvent[],
  chaos: TransportChaos | undefined,
  replays: number,
  replayStart: number,
): Delivery[] {
  const out: Delivery[] = [];
  if (!chaos) {
    for (const event of events) out.push({ at: event.ts, event });
  } else {
    const rng = createRng(chaos.seed);
    for (const event of shuffled(events, rng)) {
      out.push({ at: event.ts + Math.floor(rng.next() * chaos.maxDelayMs), event });
      if (rng.next() < chaos.duplicateRate) {
        out.push({ at: event.ts + Math.floor(rng.next() * chaos.maxDelayMs), event });
      }
    }
  }
  for (let r = 0; r < replays; r++) {
    for (const event of events) out.push({ at: replayStart + r * MINUTE, event });
  }
  // Stable sort keeps the shuffled order for deliveries that land on the same ms.
  return out.sort((a, b) => a.at - b.at);
}
