import type { IncidentKind } from '../domain/types.js';
import { GroundedExplainer } from '../explainer/grounded.js';
import { runSimulation, type SimulationResult } from '../sim/run.js';
import { MINUTE } from '../util/clock.js';
import type { EvalCase } from './cases.js';

export interface CaseResult {
  id: string;
  title: string;
  truth: IncidentKind | null;
  detected: IncidentKind | null;
  detectionCorrect: boolean;
  expectedExplanation: EvalCase['expectedExplanation'];
  explanation: IncidentKind | 'unknown' | null;
  explanationCorrect: boolean | null;
  summary: string | null;
  incidents: number;
  firstPages: number;
  falsePages: number;
  duplicatePages: number;
  deadLetters: number;
  deadLettersExpected: boolean;
  /** Minutes from fault start to the first delivered page. */
  timeToPageMin: number | null;
  timeToExplainMs: number | null;
  costUsd: number;
}

export interface EvalSummary {
  cases: number;
  faultCases: number;
  detectionAccuracy: number;
  explanationAccuracy: number;
  explanationsScored: number;
  falsePages: number;
  duplicatePages: number;
  unexpectedDeadLetters: number;
  p50TimeToPageMin: number | null;
  p95TimeToPageMin: number | null;
  p95TimeToExplainMs: number | null;
  totalCostUsd: number;
  costPerIncidentUsd: number;
  passed: boolean;
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] ?? null;
}

export function scoreCase(c: EvalCase, r: SimulationResult): CaseResult {
  const first = r.incidents[0];
  const firstPages = r.inbox.filter((e) => e.page.level === 1);
  const keys = r.inbox.map((e) => `${e.page.incidentId}/${e.page.level}`);
  const repeatedKeys = keys.length - new Set(keys).size;
  const extraIncidents = c.truth ? Math.max(0, r.incidents.length - 1) : 0;
  const ex = first?.explanation;
  const said: CaseResult['explanation'] = ex
    ? ex.status === 'explained'
      ? ex.rootCause
      : 'unknown'
    : null;
  const firstDelivered = firstPages[0]?.receivedAt;

  return {
    id: c.id,
    title: c.title,
    truth: c.truth,
    detected: first?.kind ?? null,
    detectionCorrect:
      (first?.kind ?? null) === c.truth && (c.truth !== null || r.incidents.length === 0),
    expectedExplanation: c.expectedExplanation,
    explanation: said,
    explanationCorrect: c.truth === null ? null : said === c.expectedExplanation,
    summary: ex?.summary ?? null,
    incidents: r.incidents.length,
    firstPages: firstPages.length,
    falsePages: c.truth === null ? firstPages.length : 0,
    duplicatePages: repeatedKeys + extraIncidents,
    deadLetters: r.deadLetters.length,
    deadLettersExpected: c.expectDeadLetters ?? false,
    timeToPageMin:
      firstDelivered !== undefined && r.faultStartedAt !== null
        ? (firstDelivered - r.faultStartedAt) / MINUTE
        : null,
    timeToExplainMs: ex ? ex.durationMs : null,
    costUsd: r.stats.explainCostUsd,
  };
}

export function summarise(results: CaseResult[]): EvalSummary {
  const fault = results.filter((r) => r.truth !== null);
  const scored = results.filter((r) => r.explanationCorrect !== null);
  const pageTimes = results.flatMap((r) => (r.timeToPageMin === null ? [] : [r.timeToPageMin]));
  const explainTimes = results.flatMap((r) =>
    r.timeToExplainMs === null ? [] : [r.timeToExplainMs],
  );
  const incidents = results.reduce((a, r) => a + r.incidents, 0);
  const totalCostUsd = results.reduce((a, r) => a + r.costUsd, 0);
  const falsePages = results.reduce((a, r) => a + r.falsePages, 0);
  const duplicatePages = results.reduce((a, r) => a + r.duplicatePages, 0);
  const unexpectedDeadLetters = results.reduce(
    (a, r) => a + (r.deadLettersExpected ? 0 : r.deadLetters),
    0,
  );
  return {
    cases: results.length,
    faultCases: fault.length,
    detectionAccuracy: results.filter((r) => r.detectionCorrect).length / results.length,
    explanationAccuracy:
      scored.filter((r) => r.explanationCorrect).length / Math.max(1, scored.length),
    explanationsScored: scored.length,
    falsePages,
    duplicatePages,
    unexpectedDeadLetters,
    p50TimeToPageMin: percentile(pageTimes, 50),
    p95TimeToPageMin: percentile(pageTimes, 95),
    p95TimeToExplainMs: percentile(explainTimes, 95),
    totalCostUsd,
    costPerIncidentUsd: incidents === 0 ? 0 : totalCostUsd / incidents,
    passed: duplicatePages === 0 && falsePages === 0 && unexpectedDeadLetters === 0,
  };
}

export async function runEval(
  cases: EvalCase[],
  explainer: GroundedExplainer = new GroundedExplainer(),
): Promise<{ results: CaseResult[]; summary: EvalSummary }> {
  const results: CaseResult[] = [];
  for (const c of cases) {
    results.push(scoreCase(c, await runSimulation({ ...c.options, explainer })));
  }
  return { results, summary: summarise(results) };
}
