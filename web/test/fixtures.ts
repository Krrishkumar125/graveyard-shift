import type { Api } from '../src/api.js';
import type { LiveSnapshot } from '../src/types.js';

const T0 = Date.UTC(2026, 9, 31, 23, 0);
const MIN = 60_000;

/** A small hand-built snapshot: one P1 bad deploy, one page, explained. */
export function pagedSnapshot(status: 'open' | 'acknowledged' | 'resolved' = 'open'): LiveSnapshot {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    scenario: 'bad_deploy',
    seed: 42,
    expected: 'bad_deploy',
    faultStartedAt: T0 + 12 * MIN,
    startedAt: T0,
    endsAt: T0 + 40 * MIN,
    now: T0 + 20 * MIN,
    done: false,
    speed: 60,
    incidents: [
      {
        id: 'inc-abcdef12-1',
        seq: 1,
        fingerprint: 'abcdef1234567890',
        service: 'ledger',
        kind: 'bad_deploy',
        scope: 'dep-002a',
        severity: 'P1',
        status,
        openedAt: T0 + 16 * MIN,
        windowStart: T0 + 13 * MIN,
        peak: 0.23,
        evidenceIds: ['e1', 'e2'],
        suppressedDetections: 0,
        explanation: {
          status: 'explained',
          rootCause: 'bad_deploy',
          summary: 'ledger errors reached 23% about 1 min after deploy dep-002a.',
          citations: ['e1', 'e2'],
          source: 'local',
          costUsd: 0,
          durationMs: 0,
        },
      },
    ],
    inbox: [
      {
        receivedAt: T0 + 16 * MIN,
        page: {
          pageId: 'inc-abcdef12-1-L1',
          incidentId: 'inc-abcdef12-1',
          level: 1,
          responder: { id: 'raven', name: 'Raven', capCode: '1001' },
          code: '911*666*03*0001*1',
          text: 'P1 ledger bad deploy #1 L1',
          service: 'ledger',
          kind: 'bad_deploy',
          severity: 'P1',
          scheduledAt: T0 + 16 * MIN,
        },
      },
    ],
    deadLetters: [],
    timeline: [
      {
        ts: T0 + 16 * MIN,
        type: 'opened',
        incidentId: 'inc-abcdef12-1',
        kind: 'bad_deploy',
        severity: 'P1',
      },
    ],
    evidence: [
      { id: 'e1', ts: T0 + 11 * MIN, text: 'deploy dep-002a v2.64.4' },
      { id: 'e2', ts: T0 + 13 * MIN, text: 'metric error_rate=0.226' },
    ],
    stats: {
      eventsGenerated: 100,
      deliveries: 100,
      eventsAccepted: 94,
      duplicateEventsDropped: 0,
      lateEvents: 0,
      lateDeploys: 0,
      incidentsRelinked: 0,
      invalidEvents: 0,
      incidentsOpened: 1,
      detectionsSuppressed: 4,
      pagesQueued: 1,
      duplicatePagesBlocked: 0,
      pagesDelivered: 1,
      deliveryRetries: 0,
      deadLettered: 0,
      inboxPages: 1,
      explanations: 1,
      explanationsUnknown: 0,
      explainCostUsd: 0,
    },
    feed: {
      received: 120,
      total: 160,
      recent: [
        {
          at: T0 + 13 * MIN,
          eventId: 'e2',
          service: 'ledger',
          text: 'metric error_rate=0.226',
          verdict: 'accepted',
        },
        {
          at: T0 + 14 * MIN,
          eventId: 'e2',
          service: 'ledger',
          text: 'metric error_rate=0.226',
          verdict: 'duplicate',
        },
        {
          at: T0 + 15 * MIN,
          eventId: 'e0',
          service: 'search',
          text: 'metric latency_p95_ms=210',
          verdict: 'late',
        },
      ],
    },
    escalations: [
      {
        incidentId: 'inc-abcdef12-1',
        steps: [
          { level: 1, responder: 'Raven', scheduledAt: T0 + 16 * MIN, state: 'sent' },
          {
            level: 2,
            responder: 'Ash',
            scheduledAt: T0 + 21 * MIN,
            state: status === 'open' ? 'waiting' : 'cancelled',
          },
          {
            level: 3,
            responder: 'The Sexton',
            scheduledAt: T0 + 26 * MIN,
            state: status === 'open' ? 'waiting' : 'cancelled',
          },
        ],
      },
    ],
  };
}

export function fakeApi(overrides: Partial<Api> = {}): Api {
  const snap = pagedSnapshot();
  return {
    startShift: () => Promise.resolve(snap),
    getShift: () => Promise.resolve(snap),
    acknowledge: () => Promise.resolve(pagedSnapshot('acknowledged')),
    resolve: () => Promise.resolve(pagedSnapshot('resolved')),
    fastForward: () => Promise.resolve(snap),
    spend: () => Promise.resolve({ explainer: 'local', phase: 'window', remainingUsd: 1 }),
    ...overrides,
  };
}
