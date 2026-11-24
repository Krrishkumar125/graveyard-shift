import { afterAll, describe, expect, it } from 'vitest';
import { BullDeliveryQueue } from '../../src/paging/bullmq-queue.js';
import { EscalationEngine, policyWithStep } from '../../src/paging/escalation.js';
import { FlakyNotifier, PagerInbox, failFirst } from '../../src/paging/notifiers.js';
import type { PageRequest } from '../../src/paging/types.js';
import { T0, incident } from '../helpers/fixtures.js';

const REDIS_URL = process.env.REDIS_URL;

function pages(id: string): PageRequest[] {
  const engine = new EscalationEngine(policyWithStep(5, 1));
  engine.start(incident({ id }));
  return engine.due(T0);
}

async function waitFor(check: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timed out waiting');
}

// Runs in CI against a Redis service container. Locally: REDIS_URL=redis://127.0.0.1:6379 npm run test:redis
describe.skipIf(!REDIS_URL)('BullMQ delivery queue (needs Redis)', () => {
  const run = `t${Date.now().toString(36)}`;
  const connection = { url: REDIS_URL ?? '', maxRetriesPerRequest: null };
  const queues: BullDeliveryQueue[] = [];
  const make = (name: string, inbox: PagerInbox, failures: number): BullDeliveryQueue => {
    const q = new BullDeliveryQueue({
      connection,
      name: `${run}-${name}`,
      notifier: new FlakyNotifier(inbox, failFirst(failures)),
      retry: { maxAttempts: 3, baseDelayMs: 20 },
    });
    queues.push(q);
    return q;
  };

  afterAll(async () => {
    for (const q of queues) {
      await q.queue.obliterate({ force: true });
      await q.deadQueue.obliterate({ force: true });
      await q.close();
    }
  });

  it('delivers once and treats a second enqueue as a duplicate', async () => {
    const inbox = new PagerInbox(() => Date.now());
    const q = make('once', inbox, 0);
    const [page] = pages('inc-bull-1');
    if (!page) throw new Error('no page');
    expect(await q.enqueue(page)).toBe('queued');
    expect(await q.enqueue(page)).toBe('duplicate');
    await waitFor(() => inbox.size === 1);
    expect(await q.enqueue(page)).toBe('duplicate');
    expect(inbox.size).toBe(1);
  });

  it('retries with backoff and then delivers', async () => {
    const inbox = new PagerInbox(() => Date.now());
    const q = make('retry', inbox, 2);
    const [page] = pages('inc-bull-2');
    if (!page) throw new Error('no page');
    await q.enqueue(page);
    await waitFor(() => inbox.size === 1);
    expect(q.stats.retries).toBe(2);
  });

  it('moves an exhausted page to the dead letter queue', async () => {
    const inbox = new PagerInbox(() => Date.now());
    const q = make('dead', inbox, 99);
    const [page] = pages('inc-bull-3');
    if (!page) throw new Error('no page');
    await q.enqueue(page);
    await waitFor(async () => (await q.deadQueue.getJobCounts('waiting')).waiting === 1);
    const [dead] = await q.deadQueue.getJobs(['waiting']);
    expect(dead?.data.page.pageId).toBe(page.pageId);
    expect(dead?.data.attempts).toBe(3);
    expect(inbox.size).toBe(0);
  });
});
