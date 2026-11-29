import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  HOST: z.string().min(1).default('127.0.0.1'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: z.url().optional(),
  ESCALATE_AFTER_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
  /** SQLite file for incidents, pages, timeline and the spend ledger. ":memory:" keeps nothing. */
  DATABASE_PATH: z.string().min(1).default('data/graveyard-shift.db'),
  /** "local" (default, free) or "model" (needs every MODEL_* value below). */
  EXPLAINER: z.enum(['local', 'model']).default('local'),
  MODEL_BASE_URL: z.url().optional(),
  MODEL_NAME: z.string().min(1).optional(),
  MODEL_API_KEY: z.string().min(1).optional(),
  MODEL_INPUT_USD_PER_MTOK: z.coerce.number().positive().optional(),
  MODEL_OUTPUT_USD_PER_MTOK: z.coerce.number().positive().optional(),
});

export type AppConfig = z.infer<typeof EnvSchema>;

/** Empty strings count as unset, so a copied .env.example still boots. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  return EnvSchema.parse(cleaned);
}

export interface ModelSettings {
  baseUrl: string;
  model: string;
  apiKey: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
}

/**
 * Model settings only when the model explainer is switched on and fully
 * configured. Anything less means the free local explainer runs.
 */
export function modelSettings(config: AppConfig): ModelSettings | null {
  if (config.EXPLAINER !== 'model') return null;
  const {
    MODEL_BASE_URL,
    MODEL_NAME,
    MODEL_API_KEY,
    MODEL_INPUT_USD_PER_MTOK,
    MODEL_OUTPUT_USD_PER_MTOK,
  } = config;
  if (
    !MODEL_BASE_URL ||
    !MODEL_NAME ||
    !MODEL_API_KEY ||
    !MODEL_INPUT_USD_PER_MTOK ||
    !MODEL_OUTPUT_USD_PER_MTOK
  ) {
    return null;
  }
  return {
    baseUrl: MODEL_BASE_URL,
    model: MODEL_NAME,
    apiKey: MODEL_API_KEY,
    inputUsdPerMTok: MODEL_INPUT_USD_PER_MTOK,
    outputUsdPerMTok: MODEL_OUTPUT_USD_PER_MTOK,
  };
}
