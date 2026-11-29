import type { DeployEvent, LogEvent, MetricEvent, TelemetryEvent } from '../domain/types.js';
import { THRESHOLDS } from '../detectors/rules.js';
import { MINUTE } from '../util/clock.js';
import { unknown, type ExplanationBody } from './schema.js';
import type { ExplainInput, ExplainOutput, Explainer } from './types.js';

const MAX_LOG_CITES = 3;

/**
 * Deterministic explainer. It reads only the incident's evidence events and
 * fills a fixed sentence for the cause those events support. If the metrics
 * are not backed by at least one log line or deploy record it says unknown.
 * It costs nothing and gives the same answer every time.
 */
export class LocalExplainer implements Explainer {
  explain(input: ExplainInput): Promise<ExplainOutput> {
    return Promise.resolve({ body: explainLocally(input), source: 'local', costUsd: 0 });
  }
}

export function explainLocally({ incident, evidence }: ExplainInput): ExplanationBody {
  const metrics = evidence.filter((e): e is MetricEvent => e.kind === 'metric');
  const logs = evidence.filter((e): e is LogEvent => e.kind === 'log' && e.level !== 'info');
  const deploys = evidence.filter((e): e is DeployEvent => e.kind === 'deploy');
  const svc = incident.service;

  if (metrics.length < 2) {
    return unknown(
      'thin_evidence',
      `Fewer than two metric points survived for ${svc}. Not enough to name a cause.`,
    );
  }
  if (logs.length === 0 && deploys.length === 0) {
    return unknown(
      'thin_evidence',
      `${svc} metrics crossed the threshold, but no log line or deploy record backs up a cause.`,
    );
  }

  const errorRates = metrics.filter((m) => m.name === 'error_rate');
  const latency = metrics.filter((m) => m.name === 'latency_p95_ms');
  const queue = metrics.filter((m) => m.name === 'queue_depth');
  const errorLogs = logs.filter((l) => l.level === 'error');
  const cite = (...groups: TelemetryEvent[][]): string[] => groups.flat().map((e) => e.id);
  const topLog = (list: LogEvent[]): LogEvent[] => list.slice(0, MAX_LOG_CITES);
  const quote = (l: LogEvent | undefined): string =>
    l ? ` Logs: "${l.message}"${l.status ? ` (${l.status})` : ''}.` : '';
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const peak = (list: MetricEvent[]): number => Math.max(...list.map((m) => m.value));

  if (errorRates.length >= 2 && peak(errorRates) > THRESHOLDS.errorRate) {
    const deploy = deploys.at(-1);
    const firstHigh = errorRates.find((m) => m.value > THRESHOLDS.errorRate);
    if (deploy && firstHigh) {
      const gapMin = Math.max(0, Math.round((firstHigh.ts - deploy.ts) / MINUTE));
      const logsFromDeploy = errorLogs.filter((l) => l.deployId === deploy.deployId);
      return {
        status: 'explained',
        rootCause: 'bad_deploy',
        summary: clip(
          `${svc} errors reached ${pct(peak(errorRates))} about ${gapMin} min after deploy ${deploy.deployId} (${deploy.version}).${quote(logsFromDeploy[0] ?? errorLogs[0])}`,
        ),
        citations: cite(
          [deploy],
          errorRates,
          topLog(logsFromDeploy.length ? logsFromDeploy : errorLogs),
        ),
      };
    }
    if (errorLogs.length > 0) {
      return {
        status: 'explained',
        rootCause: 'error_burst',
        summary: clip(
          `${svc} error rate hit ${pct(peak(errorRates))} for ${errorRates.length} min with no deploy in the evidence window.${quote(errorLogs[0])}`,
        ),
        citations: cite(errorRates, topLog(errorLogs)),
      };
    }
  }

  if (latency.length >= 2 && peak(latency) > THRESHOLDS.latencyP95Ms && logs.length > 0) {
    return {
      status: 'explained',
      rootCause: 'latency_spike',
      summary: clip(
        `${svc} p95 latency reached ${Math.round(peak(latency))} ms for ${latency.length} min while errors stayed normal.${quote(logs[0])}`,
      ),
      citations: cite(latency, topLog(logs)),
    };
  }

  if (queue.length >= 2 && peak(queue) > THRESHOLDS.queueDepth && logs.length > 0) {
    const first = queue[0]?.value ?? 0;
    return {
      status: 'explained',
      rootCause: 'queue_backlog',
      summary: clip(
        `${svc} queue grew from ${Math.round(first)} to ${Math.round(peak(queue))} jobs over ${queue.length} min.${quote(logs[0])}`,
      ),
      citations: cite(queue, topLog(logs)),
    };
  }

  return unknown('thin_evidence', `The evidence for ${svc} does not point to one cause.`);
}

function clip(text: string): string {
  return text.length <= 280 ? text : `${text.slice(0, 277)}...`;
}
