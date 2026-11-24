import { describe, expect, it } from 'vitest';
import { EscalationEngine, policyWithStep } from '../../src/paging/escalation.js';
import { MemoryDeliveryQueue, retryDelay } from '../../src/paging/memory-queue.js';
import { FlakyNotifier, PagerInbox, failFirst } from '../../src/paging/notifiers.js';
import type { PageRequest } from '../../src/paging/types.js';
import { ManualClock } from '../../src/util/clock.js';
import { T0, incident } from '../helpers/fixtures.js';

function firstPage(): PageRequest {
  const engine = new EscalationEngine(policyWithStep(5));
  engine.start(incident());
  const [page] = engine.due(T0);
  if (!page) throw new Error('no page');
  return page;
}

describe('memory delivery queue', () => {
  it('doubles the retry delay each time', () => {
    const policy = { maxAttempts: 5, baseDelayMs: 1000 };
    expect([1, 2, 3, 4].map((a) => retryDelay(policy, a))).toEqual([1000, 2000, 4000, 8000]);
  });

  it('delivers a page and refuses to queue it twice', async () => {
    const clock = new ManualClock(T0);
    const inbox = new PagerInbox(() => clock.now());
    const q = new MemoryDeliveryQueue(inbox, clock);
    const page = firstPage();
    expect(await q.enqueue(page)).toBe('queued');
    expect(await q.enqueue(page)).toBe('duplicate');
    await q.drain();
    expect(await q.enqueue(page)).toBe('duplicate');
    expect(inbox.size).toBe(1);
    expect(q.stats).toMatchObject({ enqueued: 1, duplicateEnqueues: 2, delivered: 1 });
  });

  it('retries on the backoff schedule and then succeeds', async () => {
    const clock = new ManualClock(T0);
    const inbox = new PagerInbox(() => clock.now());
    const q = new MemoryDeliveryQueue(new FlakyNotifier(inbox, failFirst(2)), clock, {
      maxAttempts: 4,
      baseDelayMs: 1000,
    });
    await q.enqueue(firstPage());
    await q.drain();
    expect(q.nextRunAt()).toBe(T0 + 1000);
    clock.advance(999);
    await q.drain();
    expect(q.stats.retries).toBe(1);
    clock.advance(1);
    await q.drain();
    expect(q.nextRunAt()).toBe(T0 + 3000);
    clock.advance(2000);
    await q.drain();
    expect(inbox.size).toBe(1);
    expect(q.stats).toMatchObject({ delivered: 1, retries: 2, deadLettered: 0 });
    expect(q.pendingCount).toBe(0);
  });

  it('dead letters a page that never gets through', async () => {
    const clock = new ManualClock(T0);
    const inbox = new PagerInbox(() => clock.now());
    const q = new MemoryDeliveryQueue(new FlakyNotifier(inbox, () => true), clock, {
      maxAttempts: 3,
      baseDelayMs: 10,
    });
    await q.enqueue(firstPage());
    for (let i = 0; i < 10; i++) {
      await q.drain();
      clock.advance(100);
    }
    expect(inbox.size).toBe(0);
    expect(q.deadLetters).toHaveLength(1);
    expect(q.deadLetters[0]).toMatchObject({ attempts: 3 });
    expect(q.deadLetters[0]?.lastError).toMatch(/attempt 3/);
  });

  it('rejects a policy with no attempts', () => {
    const clock = new ManualClock(T0);
    expect(
      () =>
        new MemoryDeliveryQueue(new PagerInbox(() => 0), clock, { maxAttempts: 0, baseDelayMs: 1 }),
    ).toThrow();
  });
});

describe('pager inbox', () => {
  it('shows a redelivered page only once', async () => {
    const inbox = new PagerInbox(() => T0);
    const page = firstPage();
    await inbox.deliver(page);
    await inbox.deliver(page);
    expect(inbox.size).toBe(1);
    expect(inbox.redeliveriesIgnored).toBe(1);
  });
});
