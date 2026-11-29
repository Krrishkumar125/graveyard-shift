import type { Incident, TelemetryEvent } from '../domain/types.js';
import type { ExplanationBody, ExplainerSource } from './schema.js';

export interface ExplainInput {
  incident: Incident;
  /** Only the events the detectors attached to this incident. */
  evidence: readonly TelemetryEvent[];
  now: number;
}

export interface ExplainOutput {
  body: ExplanationBody;
  source: ExplainerSource;
  costUsd: number;
}

export interface Explainer {
  explain(input: ExplainInput): Promise<ExplainOutput>;
}
