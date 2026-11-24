import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EscalationEngine } from '../../src/paging/escalation.js';
import type { PageRequest } from '../../src/paging/types.js';
import { MINUTE } from '../../src/util/clock.js';
import { T0, incident } from '../helpers/fixtures.js';

/** Strictly ascending delays starting at 0, one to six levels. */
const delays = fc
  .uniqueArray(fc.integer({ min: 1, max: 120 }), { minLength: 0, maxLength: 5 })
  .map((xs) => [0, ...xs.sort((a, b) => a - b)]);

describe('property: escalation order holds', () => {
  it('pages levels in order, each no earlier than scheduled, and none after an ack', () => {
    fc.assert(
      fc.property(
        delays,
        fc.array(fc.integer({ min: 0, max: 200 * 60 }), { minLength: 1, maxLength: 60 }),
        fc.option(fc.integer({ min: 0, max: 200 * 60 }), { nil: undefined }),
        (levelDelaysMin, tickSecs, ackSec) => {
          const engine = new EscalationEngine({ levelDelaysMin });
          engine.start(incident());
          const ticks = [...new Set(tickSecs)].sort((a, b) => a - b).map((s) => T0 + s * 1000);
          const ackAt = ackSec === undefined ? undefined : T0 + ackSec * 1000;
          const sent: { page: PageRequest; at: number }[] = [];
          let acked = false;
          for (const now of ticks) {
            if (ackAt !== undefined && !acked && now >= ackAt) {
              engine.stop('inc-test-1');
              acked = true;
            }
            for (const page of engine.due(now)) sent.push({ page, at: now });
          }
          const levels = sent.map((s) => s.page.level);
          // A prefix of 1, 2, 3, ... with no gaps and no repeats.
          expect(levels).toEqual(levels.map((_, i) => i + 1));
          for (const { page, at } of sent) {
            expect(at).toBeGreaterThanOrEqual(page.scheduledAt);
            expect(page.scheduledAt).toBe(T0 + (levelDelaysMin[page.level - 1] ?? NaN) * MINUTE);
            if (ackAt !== undefined) expect(at).toBeLessThan(ackAt);
          }
          // With no ack, every level due by the last tick has gone out.
          const last = ticks.at(-1) ?? T0;
          if (ackAt === undefined) {
            expect(sent.length).toBe(levelDelaysMin.filter((d) => T0 + d * MINUTE <= last).length);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it('each responder in the chain is paged at most once per incident', () => {
    fc.assert(
      fc.property(delays, (levelDelaysMin) => {
        const engine = new EscalationEngine({ levelDelaysMin });
        engine.start(incident());
        const all = [...engine.due(T0 + 1000 * MINUTE), ...engine.due(T0 + 2000 * MINUTE)];
        expect(new Set(all.map((p) => p.pageId)).size).toBe(levelDelaysMin.length);
        expect(all).toHaveLength(levelDelaysMin.length);
      }),
    );
  });
});
