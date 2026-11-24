import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SCENARIOS, SCENARIO_KINDS } from '../generator/scenarios.js';
import { policyWithStep } from '../paging/escalation.js';
import { runSimulation, type SimulationOptions } from '../sim/run.js';

export interface AppOptions {
  logLevel?: string;
  escalateAfterMin?: number;
  version?: string;
}

const SimulationBody = z
  .object({
    scenario: z.enum(SCENARIO_KINDS),
    seed: z
      .number()
      .int()
      .min(0)
      .max(2 ** 31 - 1)
      .default(1),
    chaos: z
      .object({
        seed: z
          .number()
          .int()
          .min(0)
          .max(2 ** 31 - 1)
          .default(7),
        duplicateRate: z.number().min(0).max(1).default(0.3),
        maxDelaySec: z.number().min(0).max(110).default(60),
      })
      .optional(),
    replays: z.number().int().min(0).max(3).default(0),
    ackAfterMin: z.number().min(0).max(60).optional(),
    carrierFailures: z.number().int().min(0).max(10).default(0),
  })
  .strict();

export function buildApp(opts: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: {
      level: opts.logLevel ?? 'info',
      redact: ['req.headers.authorization', 'req.headers.cookie'],
    },
    bodyLimit: 16 * 1024,
  });
  const escalateAfterMin = opts.escalateAfterMin ?? 5;

  app.get('/health', () => ({ status: 'ok', version: opts.version ?? 'dev' }));

  app.get('/api/scenarios', () =>
    SCENARIO_KINDS.map((kind) => {
      const s = SCENARIOS[kind];
      return { kind, service: s.service, expected: s.expected, summary: s.summary };
    }),
  );

  app.post('/api/simulations', async (req, reply) => {
    const parsed = SimulationBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'invalid_request', issues: z.treeifyError(parsed.error) });
    }
    const body = parsed.data;
    const options: SimulationOptions = {
      scenario: body.scenario,
      seed: body.seed,
      replays: body.replays,
      carrierFailures: body.carrierFailures,
      policy: policyWithStep(escalateAfterMin),
    };
    if (body.chaos) {
      options.chaos = {
        seed: body.chaos.seed,
        duplicateRate: body.chaos.duplicateRate,
        maxDelayMs: body.chaos.maxDelaySec * 1000,
      };
    }
    if (body.ackAfterMin !== undefined) options.ackAfterMin = body.ackAfterMin;
    return runSimulation(options);
  });

  return app;
}
