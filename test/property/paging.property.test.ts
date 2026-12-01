import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DetectionPipeline } from '../../src/detectors/pipeline.js';
import { generate } from '../../src/generator/generate.js';
import { SCENARIOS, SCENARIO_KINDS } from '../../src/generator/scenarios.js';
import { IncidentStore } from '../../src/incidents/store.js';
import { runSimulation } from '../../src/sim/run.js';
import { MINUTE } from '../../src/util/clock.js';
import { T0 } from '../helpers/fixtures.js';

const scenario = fc.constantFrom(...SCENARIO_KINDS);
const seed = fc.integer({ min: 0, max: 2 ** 31 - 1 });
const LATENESS = 2 * MINUTE;

describe('property: no double page', () => {
  it('any order, duplication or replay of a scenario gives exactly one page per incident and level', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenario,
        seed,
        fc.record({
          seed: fc.integer({ min: 0, max: 10_000 }),
          duplicateRate: fc.double({ min: 0, max: 1, noNaN: true }),
          // Strictly inside the lateness window, so nothing counts as late.
          maxDelayMs: fc.integer({ min: 0, max: LATENESS - 1 }),
        }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        fc.option(fc.integer({ min: 0, max: 12 }), { nil: undefined }),
        async (kind, s, chaos, replays, carrierFailures, ackAfterMin) => {
          const opts = {
            scenario: kind,
            seed: s,
            chaos,
            replays,
            carrierFailures,
            latenessMs: LATENESS,
          };
          const result = await runSimulation(
            ackAfterMin === undefined ? opts : { ...opts, ackAfterMin },
          );
          const expected = SCENARIOS[kind].expected;

          // One incident for a faulty scenario, none for a quiet night, and of the right kind.
          expect(result.incidents.map((i) => i.kind)).toEqual(expected ? [expected] : []);

          // Exactly one inbox entry per (incident, level), and every incident got its first page.
          const keys = result.inbox.map((e) => `${e.page.incidentId}/${e.page.level}`);
          expect(new Set(keys).size).toBe(keys.length);
          for (const incident of result.incidents) {
            expect(
              result.inbox.filter((e) => e.page.incidentId === incident.id && e.page.level === 1),
            ).toHaveLength(1);
          }
          // Live deliveries are all inside the lateness window, so every event is
          // accepted once. Anything rejected (duplicate or, for replays older
          // than the dedupe window, late) is a redelivery.
          expect(result.stats.deadLettered).toBe(0);
          expect(result.stats.eventsAccepted).toBe(result.stats.eventsGenerated);
          expect(
            result.stats.eventsAccepted +
              result.stats.duplicateEventsDropped +
              result.stats.lateEvents,
          ).toBe(result.stats.deliveries);
          if (replays === 0) expect(result.stats.lateEvents).toBe(0);
          expect(result.stats.lateDeploys).toBe(0);
        },
      ),
      { numRuns: 80 },
    );
  });

  it('the pipeline judges the same set of events identically whatever the arrival order', () => {
    fc.assert(
      fc.property(
        scenario,
        seed,
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 1, max: 3 }),
        (kind, s, shuffleSeed, copies) => {
          const events = generate({ scenario: kind, seed: s });
          const end = T0 + 90 * MINUTE;
          const ordered = new DetectionPipeline({ latenessMs: LATENESS });
          for (const e of events) ordered.ingest(e);
          const expected = ordered.close(end);

          const messy =
            fc.sample(
              fc.shuffledSubarray(
                Array.from({ length: events.length * copies }, (_, i) => i),
                {
                  minLength: events.length * copies,
                },
              ),
              { seed: shuffleSeed, numRuns: 1 },
            )[0] ?? [];
          const pipeline = new DetectionPipeline({ latenessMs: LATENESS });
          for (const i of messy) pipeline.ingest(events[i % events.length]);
          expect(pipeline.close(end)).toEqual(expected);
          expect(pipeline.stats.duplicates).toBe(events.length * (copies - 1));
        },
      ),
      { numRuns: 100 },
    );
  });

  it('events later than the lateness window are counted and never create a second incident', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenario,
        seed,
        fc.integer({ min: 0, max: 10_000 }),
        async (kind, s, chaosSeed) => {
          const result = await runSimulation({
            scenario: kind,
            seed: s,
            chaos: { seed: chaosSeed, duplicateRate: 0.5, maxDelayMs: 6 * MINUTE },
            latenessMs: LATENESS,
          });
          expect(result.incidents.length).toBeLessThanOrEqual(1);
          const keys = result.inbox.map((e) => `${e.page.incidentId}/${e.page.level}`);
          expect(new Set(keys).size).toBe(keys.length);
          expect(result.stats.eventsAccepted + result.stats.lateEvents).toBeGreaterThanOrEqual(
            result.stats.eventsGenerated,
          );
        },
      ),
      { numRuns: 40 },
    );
  });

  it('any sequence of repeated detections opens one incident per fingerprint until resolved', () => {
    const det = fc.record({
      service: fc.constantFrom('checkout', 'search', 'ledger', 'mailroom'),
      kind: fc.constantFrom('latency_spike', 'error_burst', 'queue_backlog'),
      peak: fc.double({ min: 0, max: 2000, noNaN: true }),
    });
    fc.assert(
      fc.property(fc.array(det, { minLength: 1, maxLength: 200 }), (dets) => {
        const store = new IncidentStore();
        for (const d of dets) {
          store.record(
            { ...d, scope: 'open', bucketStart: T0, windowStart: T0, evidenceIds: [] },
            T0,
          );
        }
        const distinct = new Set(dets.map((d) => `${d.service}|${d.kind}`));
        expect(store.list()).toHaveLength(distinct.size);
        expect(store.stats.opened + store.stats.suppressed).toBe(dets.length);
      }),
      { numRuns: 200 },
    );
  });
});
