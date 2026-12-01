import { loadConfig, modelSettings } from '../config.js';
import { GroundedExplainer } from '../explainer/grounded.js';
import { ModelExplainer } from '../explainer/model.js';
import { SqliteRepository } from '../persistence/sqlite.js';
import { SpendMeter } from '../spend/meter.js';
import { MINUTE } from '../util/clock.js';
import { buildApp } from './app.js';
import { ShiftManager } from './shifts.js';

const config = loadConfig();
const repo = new SqliteRepository(config.DATABASE_PATH);
const meter = new SpendMeter(repo);
const model = modelSettings(config);
const explainer = new GroundedExplainer(model ? { model: new ModelExplainer(model, meter) } : {});
const manager = new ShiftManager({
  explainer,
  repo,
  escalateAfterMin: config.ESCALATE_AFTER_MINUTES,
});
const app = buildApp({
  logLevel: config.LOG_LEVEL,
  escalateAfterMin: config.ESCALATE_AFTER_MINUTES,
  explainer,
  repo,
  meter,
  manager,
  version: process.env.npm_package_version ?? 'dev',
  trustProxy: config.TRUST_PROXY,
  rateLimits: {
    newShifts: { limit: config.RATE_LIMIT_NEW_SHIFTS, windowMs: 10 * MINUTE },
    actions: { limit: config.RATE_LIMIT_ACTIONS, windowMs: MINUTE },
  },
});

if (config.EXPLAINER === 'model' && !model) {
  app.log.warn('EXPLAINER=model but MODEL_* settings are incomplete; using the local explainer');
}

const ticker = setInterval(() => {
  manager.tickAll().catch((err: unknown) => {
    app.log.error(err);
  });
}, 1000);
ticker.unref();

const shutdown = (signal: string): void => {
  app.log.info({ signal }, 'shutting down');
  clearInterval(ticker);
  app.close().then(
    () => {
      repo.close();
      process.exit(0);
    },
    (err: unknown) => {
      app.log.error(err);
      process.exit(1);
    },
  );
};
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
