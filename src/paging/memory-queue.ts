import type { Clock } from '../util/clock.js';
import type {
  DeadLetter,
  DeliveryQueue,
  DeliveryStats,
  EnqueueResult,
  Notifier,
  PageRequest,
} from './types.js';

export interface RetryPolicy {
  /** Total tries including the first one. */
  maxAttempts: number;
  /** Delay before the first retry. Doubles on each later retry. */
  baseDelayMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 4, baseDelayMs: 2_000 };

export function retryDelay(policy: RetryPolicy, failedAttempt: number): number {
  return policy.baseDelayMs * 2 ** (failedAttempt - 1);
}

interface Job {
  page: PageRequest;
  attempts: number;
  runAt: number;
}

/**
 * In-process delivery queue with the same contract as the BullMQ queue: jobs
 * are keyed by page id so a page can only be queued once, failures retry with
 * exponential backoff, and a page that runs out of attempts lands on the dead
 * letter list. Time comes from the injected clock, which keeps tests exact.
 */
export class MemoryDeliveryQueue implements DeliveryQueue {
  private readonly known = new Set<string>();
  private pending: Job[] = [];
  readonly deadLetters: DeadLetter[] = [];
  readonly stats: DeliveryStats = {
    enqueued: 0,
    duplicateEnqueues: 0,
    delivered: 0,
    retries: 0,
    deadLettered: 0,
  };

  constructor(
    private readonly notifier: Notifier,
    private readonly clock: Clock,
    private readonly retry: RetryPolicy = DEFAULT_RETRY,
  ) {
    if (retry.maxAttempts < 1) throw new Error('maxAttempts must be at least 1');
  }

  enqueue(page: PageRequest): Promise<EnqueueResult> {
    if (this.known.has(page.pageId)) {
      this.stats.duplicateEnqueues++;
      return Promise.resolve('duplicate');
    }
    this.known.add(page.pageId);
    this.pending.push({ page, attempts: 0, runAt: this.clock.now() });
    this.stats.enqueued++;
    return Promise.resolve('queued');
  }

  /** Run every job that is due now. Retries scheduled for later stay queued. */
  async drain(): Promise<void> {
    const now = this.clock.now();
    const due = this.pending
      .filter((j) => j.runAt <= now)
      .sort((a, b) => a.runAt - b.runAt || a.page.pageId.localeCompare(b.page.pageId));
    this.pending = this.pending.filter((j) => j.runAt > now);
    for (const job of due) {
      job.attempts++;
      try {
        await this.notifier.deliver(job.page, job.attempts);
        this.stats.delivered++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (job.attempts >= this.retry.maxAttempts) {
          this.deadLetters.push({
            page: job.page,
            attempts: job.attempts,
            lastError: message,
            failedAt: now,
          });
          this.stats.deadLettered++;
        } else {
          this.stats.retries++;
          this.pending.push({ ...job, runAt: now + retryDelay(this.retry, job.attempts) });
        }
      }
    }
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  nextRunAt(): number | undefined {
    return this.pending.reduce<number | undefined>(
      (min, j) => (min === undefined || j.runAt < min ? j.runAt : min),
      undefined,
    );
  }
}
