import { z } from 'zod';
import type { TelemetryEvent } from '../domain/types.js';
import type { SpendMeter } from '../spend/meter.js';
import { ExplanationBodySchema, unknown } from './schema.js';
import type { ExplainInput, ExplainOutput, Explainer } from './types.js';
import { verifyCitations } from './verify.js';

export interface ModelConfig {
  /** Base URL of an OpenAI compatible chat completions API. */
  baseUrl: string;
  model: string;
  apiKey: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});

export const SYSTEM_PROMPT = [
  'You explain production incidents for an on-call engineer.',
  'Use only the evidence lines you are given. Each line starts with an event id.',
  'Reply with one JSON object and nothing else, in one of two shapes:',
  '{"status":"explained","rootCause":"latency_spike|error_burst|queue_backlog|bad_deploy","summary":"<= 280 chars","citations":["<event id>", ...]}',
  '{"status":"unknown","reason":"thin_evidence","summary":"<= 280 chars"}',
  'Cite at least two event ids from the evidence. If the evidence does not clearly support one cause, answer unknown.',
  'Do not give a severity. Do not add other fields.',
].join('\n');

export function evidenceLines(evidence: readonly TelemetryEvent[]): string {
  return evidence
    .map((e) => {
      const at = new Date(e.ts).toISOString().slice(11, 19);
      if (e.kind === 'metric') return `${e.id} ${at} metric ${e.name}=${e.value}`;
      if (e.kind === 'deploy') return `${e.id} ${at} deploy ${e.deployId} ${e.version}`;
      return `${e.id} ${at} log ${e.level}${e.status ? ` ${e.status}` : ''} ${e.route} "${e.message}"`;
    })
    .join('\n');
}

/** Conservative token estimate: about three characters per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3);
}

/**
 * Optional model explainer. Off unless configured with a key from the host
 * environment. Every call reserves its worst case cost on the spend meter
 * first and is skipped, answering unknown, when the meter refuses.
 */
export class ModelExplainer implements Explainer {
  private readonly maxOut: number;

  constructor(
    private readonly config: ModelConfig,
    private readonly meter: SpendMeter,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    this.maxOut = config.maxOutputTokens ?? 300;
  }

  costUsd(inputTokens: number, outputTokens: number): number {
    return (
      (inputTokens * this.config.inputUsdPerMTok + outputTokens * this.config.outputUsdPerMTok) /
      1_000_000
    );
  }

  async explain({ incident, evidence, now }: ExplainInput): Promise<ExplainOutput> {
    const user = `Incident: ${incident.kind} on ${incident.service}.\nEvidence:\n${evidenceLines(evidence)}`;
    const worstCase = this.costUsd(estimateTokens(SYSTEM_PROMPT + user), this.maxOut);
    const reserved = this.meter.reserve(now, worstCase);
    if (!reserved.ok) {
      return {
        body: unknown('budget', `Model call skipped: spend cap reached (${reserved.reason}).`),
        source: 'model',
        costUsd: 0,
      };
    }

    let response: Response;
    try {
      response = await this.fetchImpl(
        `${this.config.baseUrl.replace(/\/$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.config.apiKey}`,
          },
          body: JSON.stringify({
            model: this.config.model,
            max_tokens: this.maxOut,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: user },
            ],
          }),
          signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
        },
      );
    } catch {
      this.meter.release(reserved.reservation);
      return {
        body: unknown('provider_error', 'Model call failed before a reply came back.'),
        source: 'model',
        costUsd: 0,
      };
    }

    if (!response.ok) {
      // Providers do not bill for rejected requests, so nothing is committed.
      this.meter.release(reserved.reservation);
      return {
        body: unknown('provider_error', `Model call returned HTTP ${response.status}.`),
        source: 'model',
        costUsd: 0,
      };
    }

    const parsed = CompletionSchema.safeParse(await response.json().catch(() => null));
    const cost =
      parsed.success && parsed.data.usage
        ? this.costUsd(parsed.data.usage.prompt_tokens, parsed.data.usage.completion_tokens)
        : worstCase;
    this.meter.commit(reserved.reservation, cost);

    const content = parsed.success ? parsed.data.choices[0]?.message.content : null;
    let json: unknown = null;
    try {
      json = content ? JSON.parse(content) : null;
    } catch {
      json = null;
    }
    const body = ExplanationBodySchema.safeParse(json);
    if (!body.success) {
      return {
        body: unknown('invalid_output', 'Model reply did not match the explanation schema.'),
        source: 'model',
        costUsd: cost,
      };
    }
    return {
      body: verifyCitations(body.data, incident.evidenceIds),
      source: 'model',
      costUsd: cost,
    };
  }
}
