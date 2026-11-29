import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z } from 'zod';
import { GroundedExplainer } from '../explainer/grounded.js';
import { SCENARIOS, SCENARIO_KINDS } from '../generator/scenarios.js';
import { KIND_CODES, SERVICE_CODES, SEVERITY_CODES } from '../pager/codes.js';
import { policyWithStep } from '../paging/escalation.js';
import type { SqliteRepository } from '../persistence/sqlite.js';
import { runSimulation, type SimulationOptions } from '../sim/run.js';
import { SpendMeter } from '../spend/meter.js';
import { IncidentNotFound, ShiftManager, ShiftNotFound } from './shifts.js';

export interface AppOptions {
  logLevel?: string;
  escalateAfterMin?: number;
  version?: string;
  explainer?: GroundedExplainer;
  repo?: SqliteRepository;
  meter?: SpendMeter;
  manager?: ShiftManager;
  /** Folder with the built web UI. Defaults to web/dist next to the package. */
  webRoot?: string | null;
  now?: () => number;
}

const Seed = z
  .number()
  .int()
  .min(0)
  .max(2 ** 31 - 1);

const ChaosBody = z
  .object({
    seed: Seed.default(7),
    duplicateRate: z.number().min(0).max(1).default(0.3),
    maxDelaySec: z.number().min(0).max(110).default(60),
  })
  .strict();

const SimulationBody = z
  .object({
    scenario: z.enum(SCENARIO_KINDS),
    seed: Seed.default(1),
    chaos: ChaosBody.optional(),
    replays: z.number().int().min(0).max(3).default(0),
    ackAfterMin: z.number().min(0).max(60).optional(),
    carrierFailures: z.number().int().min(0).max(10).default(0),
  })
  .strict();

const ShiftBody = z
  .object({
    scenario: z.enum(SCENARIO_KINDS),
    seed: Seed.default(42),
    speed: z.number().int().min(1).max(600).default(60),
    chaos: ChaosBody.optional(),
    replays: z.number().int().min(0).max(3).default(0),
    carrierFailures: z.number().int().min(0).max(10).default(0),
    dropLogs: z.boolean().default(false),
  })
  .strict();

const IdParams = z.object({ id: z.uuid() });
const IncidentParams = z.object({
  id: z.uuid(),
  incidentId: z.string().regex(/^inc-[0-9a-f]{8}-\d{1,6}$/),
});
const AdvanceBody = z.object({ minutes: z.number().int().min(1).max(30) }).strict();

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_WEB_ROOT = resolve(here, '../../web/dist');

function badRequest(reply: FastifyReply, error: z.ZodError): FastifyReply {
  return reply.code(400).send({ error: 'invalid_request', issues: z.treeifyError(error) });
}

export function buildApp(opts: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: {
      level: opts.logLevel ?? 'info',
      redact: ['req.headers.authorization', 'req.headers.cookie'],
    },
    bodyLimit: 16 * 1024,
  });
  const escalateAfterMin = opts.escalateAfterMin ?? 5;
  const explainer = opts.explainer ?? new GroundedExplainer();
  const meter = opts.meter ?? new SpendMeter(opts.repo);
  const now = opts.now ?? (() => Date.now());
  const managerOpts: ConstructorParameters<typeof ShiftManager>[0] = {
    explainer,
    escalateAfterMin,
  };
  if (opts.repo) managerOpts.repo = opts.repo;
  const manager = opts.manager ?? new ShiftManager(managerOpts);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ShiftNotFound) return reply.code(404).send({ error: 'shift_not_found' });
    if (err instanceof IncidentNotFound)
      return reply.code(404).send({ error: 'incident_not_found' });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? 'internal_error' : 'bad_request' });
  });

  app.get('/health', () => ({
    status: 'ok',
    version: opts.version ?? 'dev',
    explainer: explainer.mode,
  }));

  app.get('/api/scenarios', () =>
    SCENARIO_KINDS.map((kind) => {
      const s = SCENARIOS[kind];
      return { kind, service: s.service, expected: s.expected, summary: s.summary };
    }),
  );

  app.get('/api/codebook', () => ({
    format: 'SEV*KIND*SVC*NNNN*L',
    severity: SEVERITY_CODES,
    kind: KIND_CODES,
    service: SERVICE_CODES,
  }));

  app.get('/api/spend', () => {
    const s = meter.summary(now());
    return {
      explainer: explainer.mode,
      phase: s.phase,
      remainingUsd: s.remainingUsd,
      periods: s.periods,
    };
  });

  app.post('/api/simulations', async (req, reply) => {
    const parsed = SimulationBody.safeParse(req.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error);
    const body = parsed.data;
    const options: SimulationOptions = {
      scenario: body.scenario,
      seed: body.seed,
      replays: body.replays,
      carrierFailures: body.carrierFailures,
      policy: policyWithStep(escalateAfterMin),
      explainer,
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

  app.post('/api/shifts', async (req, reply) => {
    const parsed = ShiftBody.safeParse(req.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error);
    const b = parsed.data;
    const snapshot = await manager.start({
      scenario: b.scenario,
      seed: b.seed,
      speed: b.speed,
      replays: b.replays,
      carrierFailures: b.carrierFailures,
      dropLogs: b.dropLogs,
      ...(b.chaos
        ? {
            chaos: {
              seed: b.chaos.seed,
              duplicateRate: b.chaos.duplicateRate,
              maxDelayMs: b.chaos.maxDelaySec * 1000,
            },
          }
        : {}),
    });
    return reply.code(201).send(snapshot);
  });

  app.get('/api/shifts/:id', async (req, reply) => {
    const p = IdParams.safeParse(req.params);
    if (!p.success) return badRequest(reply, p.error);
    return manager.get(p.data.id);
  });

  app.post('/api/shifts/:id/incidents/:incidentId/ack', async (req, reply) => {
    const p = IncidentParams.safeParse(req.params);
    if (!p.success) return badRequest(reply, p.error);
    return manager.acknowledge(p.data.id, p.data.incidentId);
  });

  app.post('/api/shifts/:id/incidents/:incidentId/resolve', async (req, reply) => {
    const p = IncidentParams.safeParse(req.params);
    if (!p.success) return badRequest(reply, p.error);
    return manager.resolve(p.data.id, p.data.incidentId);
  });

  app.post('/api/shifts/:id/advance', async (req, reply) => {
    const p = IdParams.safeParse(req.params);
    const b = AdvanceBody.safeParse(req.body ?? {});
    if (!p.success) return badRequest(reply, p.error);
    if (!b.success) return badRequest(reply, b.error);
    return manager.fastForward(p.data.id, b.data.minutes);
  });

  app.get('/api/history', (_req, reply) => {
    if (!opts.repo) return reply.send([]);
    return reply.send(opts.repo.listShifts(20));
  });

  app.get('/api/history/:id', (req, reply) => {
    const p = IdParams.safeParse(req.params);
    if (!p.success) return badRequest(reply, p.error);
    const stored = opts.repo?.loadShift(p.data.id) ?? null;
    if (!stored) return reply.code(404).send({ error: 'shift_not_found' });
    return reply.send(stored);
  });

  const webRoot = opts.webRoot === undefined ? DEFAULT_WEB_ROOT : opts.webRoot;
  if (webRoot && existsSync(webRoot)) {
    void app.register(fastifyStatic, { root: webRoot, index: 'index.html' });
  }

  return app;
}
