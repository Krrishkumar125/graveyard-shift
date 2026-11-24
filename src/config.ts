import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  HOST: z.string().min(1).default('127.0.0.1'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: z.url().optional(),
  ESCALATE_AFTER_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
});

export type AppConfig = z.infer<typeof EnvSchema>;

/** Empty strings count as unset, so a copied .env.example still boots. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  return EnvSchema.parse(cleaned);
}
