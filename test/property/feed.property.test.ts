import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { FEED_LIMIT, Shift, type ShiftSnapshot } from '../../src/sim/shift.js';
import { MINUTE } from '../../src/util/clock.js';

const explainer = new GroundedExplainer({ timer: () => 0 });

const scenario = fc.constantFrom<
  'baseline' | 'latency_spike' | 'error_burst' | 'queue_backlog' | 'bad_deploy'
>('baseline', 'latency_spike', 'error_burst', 'queue_backlog', 'bad_deploy');

const options = fc.record({
  scenario,
  seed: fc.integer({ min: 0, max: 5_000 }),
  chaos: fc.option(
    fc.record({
      seed: fc.integer({ min: 0, max: 10_000 }),
      duplicateRate: fc.double({ min: 0, max: 1, noNaN: true }),
      maxDelayMs: fc.integer({ min: 0, max: 8 * MINUTE }),
    }),
    { nil: undefined },
  ),
  replays: fc.integer({ min: 0, max: 2 }),
  dropLogs: fc.boolean(),
  deployDelayMs: fc.integer({ min: 0, max: 10 * MINUTE }),
  ackAfterMin: fc.option(fc.integer({ min: 0, max: 15 }), { nil: undefined }),
});

/** Minutes to step forward between snapshots, so invariants are checked mid shift too. */
const steps = fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 8 });

function checkFeed(snap: ShiftSnapshot): void {
  const s = snap.stats;
  const { received, total, recent } = snap.feed;
  expect(received).toBe(
    s.eventsAccepted + s.duplicateEventsDropped + s.lateEvents + s.lateDeploys + s.invalidEvents,
  );
  expect(received).toBeLessThanOrEqual(total);
  expect(total).toBe(s.deliveries);
  expect(recent.length).toBe(Math.min(received, FEED_LIMIT));
  for (let i = 1; i < recent.length; i++) {
    expect(recent[i]?.at).toBeGreaterThanOrEqual(recent[i - 1]?.at ?? 0);
  }
  const incidentIds = new Set(snap.incidents.map((i) => i.id));
  for (const e of snap.inbox) expect(incidentIds.has(e.page.incidentId)).toBe(true);
}

function checkLadder(snap: ShiftSnapshot): void {
  expect(snap.escalations.map((e) => e.incidentId)).toEqual(snap.incidents.map((i) => i.id));
  const queued = new Map<string, number>();
  for (const t of snap.timeline) {
    if (t.type === 'paged') queued.set(t.incidentId, (queued.get(t.incidentId) ?? 0) + 1);
  }
  for (const ladder of snap.escalations) {
    const incident = snap.incidents.find((i) => i.id === ladder.incidentId);
    const states = ladder.steps.map((st) => st.state);
    const sent = states.filter((st) => st === 'sent').length;
    // Sent steps come first, in level order, with nothing sent after a gap.
    expect(states.slice(0, sent).every((st) => st === 'sent')).toBe(true);
    expect(ladder.steps.map((st) => st.level)).toEqual(ladder.steps.map((_, i) => i + 1));
    expect(sent).toBe(queued.get(ladder.incidentId) ?? 0);
    if (states.includes('cancelled')) expect(incident?.status).not.toBe('open');
    if (incident?.status === 'open') expect(states.includes('cancelled')).toBe(false);
  }
}

describe('property: every delivery is accounted for and the ladder matches the pages', () => {
  it('holds at every step of any shift', async () => {
    await fc.assert(
      fc.asyncProperty(options, steps, async (opts, advance) => {
        const { chaos, ackAfterMin, ...rest } = opts;
        const shift = new Shift({
          ...rest,
          explainer,
          ...(chaos ? { chaos } : {}),
          ...(ackAfterMin !== undefined ? { ackAfterMin } : {}),
        });
        for (const min of advance) {
          await shift.advanceTo(shift.now + min * MINUTE);
          const snap = shift.snapshot();
          checkFeed(snap);
          checkLadder(snap);
        }
        await shift.runToEnd();
        const end = shift.snapshot();
        checkFeed(end);
        checkLadder(end);
        expect(end.feed.received).toBe(end.feed.total);
      }),
      { numRuns: 80 },
    );
  });
});
