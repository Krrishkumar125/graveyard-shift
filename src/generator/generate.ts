import type { DeployEvent, LogEvent, MetricEvent, TelemetryEvent } from '../domain/types.js';
import { MINUTE } from '../util/clock.js';
import { createRng } from '../util/random.js';
import { SCENARIOS, type ScenarioKind, type ScenarioSpec } from './scenarios.js';

export interface GenerateOptions {
  scenario: ScenarioKind;
  seed: number;
  /** Epoch ms of the first minute. Defaults to a fixed synthetic night. */
  startTs?: number;
  /** Override parts of the scenario spec, mostly for tests. */
  overrides?: Partial<Pick<ScenarioSpec, 'durationMin' | 'onsetMin' | 'faultMin'>>;
  /** Simulate a logging outage: emit metrics and deploys but no log lines. */
  dropLogs?: boolean;
  /** For bad_deploy: how many minutes before the fault the deploy lands. Default 1. */
  deployLeadMin?: number;
}

/** 2026-10-31T23:00:00Z, a fixed synthetic start so replays are byte-for-byte stable. */
export const DEFAULT_START_TS = Date.UTC(2026, 9, 31, 23, 0, 0);

const ROUTES: Record<string, string> = {
  checkout: '/api/pay',
  search: '/api/query',
  ledger: '/api/entries',
  mailroom: '/jobs/send',
};

/**
 * Builds a deterministic stream of synthetic telemetry for one scenario.
 * The same options always give the same events, in time order, with stable ids.
 * Baseline noise is bounded so a quiet run can never cross a detector threshold.
 */
export function generate(options: GenerateOptions): TelemetryEvent[] {
  const spec = { ...SCENARIOS[options.scenario], ...options.overrides };
  const rng = createRng(options.seed);
  const start = options.startTs ?? DEFAULT_START_TS;
  const route = ROUTES[spec.service] ?? '/';
  const events: TelemetryEvent[] = [];
  let n = 0;
  const id = (): string => `${spec.kind}-${options.seed}-${String(n++).padStart(5, '0')}`;
  const deployId = `dep-${options.seed.toString(16).padStart(4, '0')}`;

  const inFault = (m: number): boolean =>
    spec.kind !== 'baseline' && m >= spec.onsetMin && m < spec.onsetMin + spec.faultMin;

  if (spec.kind === 'bad_deploy') {
    const deploy: DeployEvent = {
      id: id(),
      kind: 'deploy',
      service: spec.service,
      ts: start + (spec.onsetMin - (options.deployLeadMin ?? 1)) * MINUTE + 20_000,
      deployId,
      version: `v2.${rng.int(10, 99)}.${rng.int(0, 9)}`,
    };
    events.push(deploy);
  }

  let queueDepth = rng.int(2, 8);
  for (let m = 0; m < spec.durationMin; m++) {
    const minuteStart = start + m * MINUTE;
    const fault = inFault(m);
    const metric = (name: MetricEvent['name'], value: number, offset: number): void => {
      events.push({
        id: id(),
        kind: 'metric',
        service: spec.service,
        ts: minuteStart + offset,
        name,
        value: Math.round(value * 1000) / 1000,
      });
    };

    let latency = rng.between(90, 180);
    let errorRate = rng.between(0, 0.012);
    if (fault && spec.kind === 'latency_spike') latency = rng.between(900, 1600);
    if (fault && spec.kind === 'error_burst') errorRate = rng.between(0.12, 0.35);
    if (fault && spec.kind === 'bad_deploy') errorRate = rng.between(0.08, 0.25);

    if (fault && spec.kind === 'queue_backlog') {
      queueDepth += rng.int(35, 60);
    } else if (queueDepth > 10) {
      queueDepth = Math.max(4, Math.floor(queueDepth * 0.6));
    } else {
      queueDepth = rng.int(2, 9);
    }

    metric('latency_p95_ms', latency, 5_000);
    metric('error_rate', errorRate, 10_000);
    metric('queue_depth', queueDepth, 15_000);

    const log = (entry: Omit<LogEvent, 'id' | 'kind' | 'service' | 'ts'>, offset: number): void => {
      if (options.dropLogs) return;
      events.push({
        id: id(),
        kind: 'log',
        service: spec.service,
        ts: minuteStart + offset,
        ...entry,
      });
    };

    log({ level: 'info', status: 200, route, message: 'request served' }, 30_000);
    if (fault && spec.kind === 'error_burst') {
      log(
        { level: 'error', status: 503, route, message: 'upstream payment gateway timed out' },
        32_000,
      );
    }
    if (fault && spec.kind === 'bad_deploy') {
      log(
        {
          level: 'error',
          status: 500,
          route,
          message: 'TypeError: cannot read balance of undefined',
          deployId,
        },
        33_000,
      );
    }
    if (fault && spec.kind === 'latency_spike') {
      log({ level: 'warn', status: 200, route, message: 'slow query over 900 ms' }, 34_000);
    }
    if (fault && spec.kind === 'queue_backlog') {
      log({ level: 'warn', route, message: 'worker heartbeat missed' }, 36_000);
    }
  }

  return events.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
}
