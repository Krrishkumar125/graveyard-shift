import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import type {
  DeadLetter,
  DeliveryQueue,
  DeliveryStats,
  EnqueueResult,
  Notifier,
  PageRequest,
} from './types.js';
import { DEFAULT_RETRY, type RetryPolicy } from './memory-queue.js';

export interface BullDeliveryOptions {
  connection: ConnectionOptions;
  notifier: Notifier;
  retry?: RetryPolicy;
  /** Prefix for queue names, so tests can run side by side. */
  name?: string;
}

/**
 * BullMQ backed delivery. The page id is the BullMQ job id, which Redis keeps
 * unique, so a second enqueue of the same page is a no-op even across
 * processes. Exhausted jobs are copied to a separate dead letter queue.
 */
export class BullDeliveryQueue implements DeliveryQueue {
  readonly queue: Queue<PageRequest>;
  readonly deadQueue: Queue<DeadLetter>;
  private readonly worker: Worker<PageRequest>;
  private readonly retry: RetryPolicy;
  readonly stats: DeliveryStats = {
    enqueued: 0,
    duplicateEnqueues: 0,
    delivered: 0,
    retries: 0,
    deadLettered: 0,
  };

  constructor(opts: BullDeliveryOptions) {
    const name = opts.name ?? 'gs-pages';
    this.retry = opts.retry ?? DEFAULT_RETRY;
    this.queue = new Queue<PageRequest>(name, { connection: opts.connection });
    this.deadQueue = new Queue<DeadLetter>(`${name}-dead`, { connection: opts.connection });
    this.worker = new Worker<PageRequest>(
      name,
      async (job: Job<PageRequest>) => {
        await opts.notifier.deliver(job.data, job.attemptsMade + 1);
      },
      { connection: opts.connection, concurrency: 4 },
    );
    this.worker.on('completed', () => {
      this.stats.delivered++;
    });
    this.worker.on('failed', (job, err) => {
      if (!job) return;
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade >= attempts) {
        this.stats.deadLettered++;
        void this.deadQueue.add(
          'dead',
          {
            page: job.data,
            attempts: job.attemptsMade,
            lastError: err.message,
            failedAt: Date.now(),
          },
          { jobId: job.id ?? job.data.pageId },
        );
      } else {
        this.stats.retries++;
      }
    });
  }

  async enqueue(page: PageRequest): Promise<EnqueueResult> {
    const existing = await this.queue.getJob(page.pageId);
    if (existing) {
      this.stats.duplicateEnqueues++;
      return 'duplicate';
    }
    await this.queue.add('page', page, {
      jobId: page.pageId,
      attempts: this.retry.maxAttempts,
      backoff: { type: 'exponential', delay: this.retry.baseDelayMs },
      removeOnComplete: false,
      removeOnFail: false,
    });
    this.stats.enqueued++;
    return 'queued';
  }

  async close(): Promise<void> {
    await this.worker.close();
    await Promise.all([this.queue.close(), this.deadQueue.close()]);
  }
}
