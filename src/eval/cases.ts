import type { IncidentKind } from '../domain/types.js';
import type { SimulationOptions } from '../sim/run.js';

export interface EvalCase {
  id: string;
  title: string;
  options: SimulationOptions;
  /** The fault that was really injected, or null for a quiet night. */
  truth: IncidentKind | null;
  /** What a correct explainer should say: a cause, or unknown when the evidence cannot support one. */
  expectedExplanation: IncidentKind | 'unknown' | null;
  /** True when every page is expected to dead letter (carrier down). */
  expectDeadLetters?: boolean;
}

const CHAOS = { seed: 11, duplicateRate: 0.5, maxDelayMs: 60_000 };

export const EVAL_CASES: EvalCase[] = [
  {
    id: 'E01',
    title: 'Quiet night',
    options: { scenario: 'baseline', seed: 1 },
    truth: null,
    expectedExplanation: null,
  },
  {
    id: 'E02',
    title: 'Latency spike',
    options: { scenario: 'latency_spike', seed: 1 },
    truth: 'latency_spike',
    expectedExplanation: 'latency_spike',
  },
  {
    id: 'E03',
    title: '5xx burst',
    options: { scenario: 'error_burst', seed: 1 },
    truth: 'error_burst',
    expectedExplanation: 'error_burst',
  },
  {
    id: 'E04',
    title: 'Queue backlog',
    options: { scenario: 'queue_backlog', seed: 1 },
    truth: 'queue_backlog',
    expectedExplanation: 'queue_backlog',
  },
  {
    id: 'E05',
    title: 'Bad deploy',
    options: { scenario: 'bad_deploy', seed: 1 },
    truth: 'bad_deploy',
    expectedExplanation: 'bad_deploy',
  },

  {
    id: 'E06',
    title: 'Quiet night, shuffled, duplicated and replayed twice',
    options: { scenario: 'baseline', seed: 2, chaos: CHAOS, replays: 2 },
    truth: null,
    expectedExplanation: null,
  },
  {
    id: 'E07',
    title: 'Latency spike, shuffled, duplicated and replayed twice',
    options: { scenario: 'latency_spike', seed: 2, chaos: CHAOS, replays: 2 },
    truth: 'latency_spike',
    expectedExplanation: 'latency_spike',
  },
  {
    id: 'E08',
    title: '5xx burst, shuffled, duplicated and replayed twice',
    options: { scenario: 'error_burst', seed: 2, chaos: CHAOS, replays: 2 },
    truth: 'error_burst',
    expectedExplanation: 'error_burst',
  },
  {
    id: 'E09',
    title: 'Queue backlog, shuffled, duplicated and replayed twice',
    options: { scenario: 'queue_backlog', seed: 2, chaos: CHAOS, replays: 2 },
    truth: 'queue_backlog',
    expectedExplanation: 'queue_backlog',
  },
  {
    id: 'E10',
    title: 'Bad deploy, shuffled, duplicated and replayed twice',
    options: { scenario: 'bad_deploy', seed: 2, chaos: CHAOS, replays: 2 },
    truth: 'bad_deploy',
    expectedExplanation: 'bad_deploy',
  },

  {
    id: 'E11',
    title: 'Latency spike, flaky carrier, acked after 3 min',
    options: { scenario: 'latency_spike', seed: 3, carrierFailures: 2, ackAfterMin: 3 },
    truth: 'latency_spike',
    expectedExplanation: 'latency_spike',
  },
  {
    id: 'E12',
    title: '5xx burst, flaky carrier, acked after 3 min',
    options: { scenario: 'error_burst', seed: 3, carrierFailures: 2, ackAfterMin: 3 },
    truth: 'error_burst',
    expectedExplanation: 'error_burst',
  },
  {
    id: 'E13',
    title: 'Queue backlog, flaky carrier, acked after 3 min',
    options: { scenario: 'queue_backlog', seed: 3, carrierFailures: 2, ackAfterMin: 3 },
    truth: 'queue_backlog',
    expectedExplanation: 'queue_backlog',
  },
  {
    id: 'E14',
    title: 'Bad deploy, flaky carrier, acked after 3 min',
    options: { scenario: 'bad_deploy', seed: 3, carrierFailures: 2, ackAfterMin: 3 },
    truth: 'bad_deploy',
    expectedExplanation: 'bad_deploy',
  },

  {
    id: 'E15',
    title: 'Latency spike during a logging outage',
    options: { scenario: 'latency_spike', seed: 4, dropLogs: true },
    truth: 'latency_spike',
    expectedExplanation: 'unknown',
  },
  {
    id: 'E16',
    title: '5xx burst during a logging outage',
    options: { scenario: 'error_burst', seed: 4, dropLogs: true },
    truth: 'error_burst',
    expectedExplanation: 'unknown',
  },
  {
    id: 'E17',
    title: 'Queue backlog during a logging outage',
    options: { scenario: 'queue_backlog', seed: 4, dropLogs: true },
    truth: 'queue_backlog',
    expectedExplanation: 'unknown',
  },
  {
    id: 'E18',
    title: 'Bad deploy during a logging outage (deploy record still there)',
    options: { scenario: 'bad_deploy', seed: 4, dropLogs: true },
    truth: 'bad_deploy',
    expectedExplanation: 'bad_deploy',
  },

  {
    id: 'E19',
    title: 'Errors 20 min after an unrelated deploy (red herring)',
    options: { scenario: 'bad_deploy', seed: 5, deployLeadMin: 20 },
    truth: 'error_burst',
    expectedExplanation: 'error_burst',
  },
  {
    id: 'E20',
    title: 'Bad deploy whose deploy record arrives 5 min late (hard case)',
    options: { scenario: 'bad_deploy', seed: 6, deployDelayMs: 5 * 60_000 },
    truth: 'bad_deploy',
    expectedExplanation: 'bad_deploy',
  },
  {
    id: 'E21',
    title: 'Quiet night, every event delivered twice',
    options: {
      scenario: 'baseline',
      seed: 99,
      chaos: { seed: 3, duplicateRate: 1, maxDelayMs: 90_000 },
    },
    truth: null,
    expectedExplanation: null,
  },
  {
    id: 'E22',
    title: '5xx burst with the pager carrier down',
    options: { scenario: 'error_burst', seed: 7, carrierFailures: 99 },
    truth: 'error_burst',
    expectedExplanation: 'error_burst',
    expectDeadLetters: true,
  },
  {
    id: 'E23',
    title: 'Queue backlog with events up to 6 min late',
    options: {
      scenario: 'queue_backlog',
      seed: 8,
      chaos: { seed: 5, duplicateRate: 0.3, maxDelayMs: 6 * 60_000 },
    },
    truth: 'queue_backlog',
    expectedExplanation: 'queue_backlog',
  },
  {
    id: 'E24',
    title: '5xx burst, replayed 3 times after it was resolved',
    options: { scenario: 'error_burst', seed: 9, ackAfterMin: 1, resolveAfterMin: 20, replays: 3 },
    truth: 'error_burst',
    expectedExplanation: 'error_burst',
  },
];
