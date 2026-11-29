import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { INCIDENT_KINDS, SERVICES } from '../../src/domain/types.js';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { ExplanationBodySchema } from '../../src/explainer/schema.js';
import { verifyCitations } from '../../src/explainer/verify.js';
import { SCENARIO_KINDS } from '../../src/generator/scenarios.js';
import { runSimulation } from '../../src/sim/run.js';

describe('property: explanations are grounded', () => {
  it('every citation in every run is in that incident evidence, and severity never changes after open', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...SCENARIO_KINDS),
        fc.integer({ min: 0, max: 2 ** 31 - 1 }),
        fc.boolean(),
        fc.option(fc.integer({ min: 0, max: 1000 }), { nil: undefined }),
        async (scenario, seed, dropLogs, chaosSeed) => {
          const opts = {
            scenario,
            seed,
            dropLogs,
            explainer: new GroundedExplainer({ timer: () => 0 }),
          };
          const r = await runSimulation(
            chaosSeed === undefined
              ? opts
              : { ...opts, chaos: { seed: chaosSeed, duplicateRate: 0.5, maxDelayMs: 60_000 } },
          );
          for (const incident of r.incidents) {
            const ex = incident.explanation;
            expect(ex).toBeDefined();
            if (ex?.status === 'explained') {
              for (const c of ex.citations) expect(incident.evidenceIds).toContain(c);
            }
            const opened = r.timeline.find(
              (t) => t.type === 'opened' && t.incidentId === incident.id,
            );
            expect(opened && 'severity' in opened ? opened.severity : undefined).toBe(
              incident.severity,
            );
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('no model reply, however strange, gets past schema plus citation check with an outside citation', () => {
    const evidence = ['ev-1', 'ev-2', 'ev-3'];
    const reply = fc.oneof(
      fc.anything(),
      fc.record({
        status: fc.constantFrom('explained', 'unknown', 'maybe'),
        rootCause: fc.constantFrom(...INCIDENT_KINDS, 'gremlins'),
        summary: fc.string({ maxLength: 300 }),
        citations: fc.array(fc.constantFrom('ev-1', 'ev-2', 'ev-3', 'ev-9', ...SERVICES), {
          maxLength: 6,
        }),
        reason: fc.constantFrom('thin_evidence', 'budget', 'x'),
      }),
    );
    fc.assert(
      fc.property(reply, (raw) => {
        const parsed = ExplanationBodySchema.safeParse(raw);
        if (!parsed.success) return;
        const body = verifyCitations(parsed.data, evidence);
        if (body.status === 'explained') {
          for (const c of body.citations) expect(evidence).toContain(c);
        }
      }),
      { numRuns: 1000 },
    );
  });
});
