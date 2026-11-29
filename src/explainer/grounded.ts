import { verifyCitations } from './verify.js';
import { LocalExplainer } from './local.js';
import type { Explanation } from './schema.js';
import type { ExplainInput, Explainer } from './types.js';

export interface GroundedExplainerOptions {
  /** Optional model explainer. When absent, only the local explainer runs. */
  model?: Explainer;
  local?: Explainer;
  /** Monotonic clock in ms for measuring time to explain. */
  timer?: () => number;
}

/**
 * The explainer the rest of the app talks to. It tries the model when one is
 * configured, falls back to the local explainer when the model cannot give a
 * grounded answer, and always runs the citation check last.
 */
export class GroundedExplainer {
  private readonly model: Explainer | undefined;
  private readonly local: Explainer;
  private readonly timer: () => number;

  constructor(opts: GroundedExplainerOptions = {}) {
    this.model = opts.model;
    this.local = opts.local ?? new LocalExplainer();
    this.timer = opts.timer ?? (() => performance.now());
  }

  get mode(): 'local' | 'model' {
    return this.model ? 'model' : 'local';
  }

  async explain(input: ExplainInput): Promise<Explanation> {
    const started = this.timer();
    const allowed = input.incident.evidenceIds;
    let costUsd = 0;
    let modelIssue: Explanation['modelIssue'];

    if (this.model) {
      const out = await this.model.explain(input);
      costUsd += out.costUsd;
      const body = verifyCitations(out.body, allowed);
      if (body.status === 'explained' || body.reason === 'thin_evidence') {
        return { ...body, source: 'model', costUsd, durationMs: this.timer() - started };
      }
      modelIssue = body.reason;
    }

    const out = await this.local.explain(input);
    const body = verifyCitations(out.body, allowed);
    const result: Explanation = {
      ...body,
      source: 'local',
      costUsd: costUsd + out.costUsd,
      durationMs: this.timer() - started,
    };
    if (modelIssue) {
      result.fallbackFrom = 'model';
      result.modelIssue = modelIssue;
    }
    return result;
  }
}
