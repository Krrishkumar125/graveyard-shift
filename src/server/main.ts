import { loadConfig } from '../config.js';
import { buildApp } from './app.js';

const config = loadConfig();
const app = buildApp({
  logLevel: config.LOG_LEVEL,
  escalateAfterMin: config.ESCALATE_AFTER_MINUTES,
});

const shutdown = (signal: string): void => {
  app.log.info({ signal }, 'shutting down');
  app.close().then(
    () => process.exit(0),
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
