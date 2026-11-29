import { z } from 'zod';
import { INCIDENT_KINDS } from '../domain/types.js';

export const UNKNOWN_REASONS = [
  'thin_evidence',
  'budget',
  'invalid_output',
  'provider_error',
  'disabled',
] as const;
export type UnknownReason = (typeof UNKNOWN_REASONS)[number];

/**
 * What an explainer may say. Strict objects, so a model that adds fields such
 * as a severity is rejected rather than quietly trusted.
 */
export const ExplainedBodySchema = z
  .object({
    status: z.literal('explained'),
    rootCause: z.enum(INCIDENT_KINDS),
    summary: z.string().trim().min(1).max(280),
    citations: z.array(z.string().min(1)).min(2).max(12),
  })
  .strict();

export const UnknownBodySchema = z
  .object({
    status: z.literal('unknown'),
    reason: z.enum(UNKNOWN_REASONS),
    summary: z.string().trim().min(1).max(280),
  })
  .strict();

export const ExplanationBodySchema = z.discriminatedUnion('status', [
  ExplainedBodySchema,
  UnknownBodySchema,
]);

export type ExplainedBody = z.infer<typeof ExplainedBodySchema>;
export type UnknownBody = z.infer<typeof UnknownBodySchema>;
export type ExplanationBody = z.infer<typeof ExplanationBodySchema>;

export type ExplainerSource = 'local' | 'model';

/** An explanation plus how it was produced. */
export type Explanation = ExplanationBody & {
  source: ExplainerSource;
  /** Set when the model path failed and the local explainer answered instead. */
  fallbackFrom?: 'model';
  /** Why the model path failed, when it did. */
  modelIssue?: UnknownReason;
  costUsd: number;
  /** Wall clock time spent producing the explanation. */
  durationMs: number;
};

export function unknown(reason: UnknownReason, summary: string): UnknownBody {
  return { status: 'unknown', reason, summary };
}
