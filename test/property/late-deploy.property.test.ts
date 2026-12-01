import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { runSimulation } from '../../src/sim/run.js';
import { MINUTE } from '../../src/util/clock.js';

describe('property: a slow deploy feed still names the deploy', () => {
  it('any deploy delay up to 10 min ends as one bad deploy incident with no double page', async () => {
    const explainer = new GroundedExplainer({ timer: () => 0 });
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5_000 }),
        fc.integer({ min: 0, max: 10 * MINUTE }),
        fc.record({
          seed: fc.integer({ min: 0, max: 10_000 }),
          duplicateRate: fc.double({ min: 0, max: 1, noNaN: true }),
          maxDelayMs: fc.integer({ min: 0, max: 2 * MINUTE - 1 }),
        }),
        async (seed, deployDelayMs, chaos) => {
          const r = await runSimulation({
            scenario: 'bad_deploy',
            seed,
            deployDelayMs,
            chaos,
            explainer,
          });
          expect(r.incidents.map((i) => i.kind)).toEqual(['bad_deploy']);
          expect(r.incidents[0]?.explanation).toMatchObject({ rootCause: 'bad_deploy' });
          const keys = r.inbox.map((e) => `${e.page.incidentId}/${e.page.level}`);
          expect(new Set(keys).size).toBe(keys.length);
          expect(r.inbox.filter((e) => e.page.level === 1)).toHaveLength(1);
        },
      ),
      { numRuns: 60 },
    );
  });
});
