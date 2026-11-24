import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EscalationEngine, policyWithStep } from '../../src/paging/escalation.js';
import { MemoryDeliveryQueue } from '../../src/paging/memory-queue.js';
import { FlakyNotifier, PagerInbox, failFirst } from '../../src/paging/notifiers.js';
import { ManualClock } from '../../src/util/clock.js';
import { T0, incident } from '../helpers/fixtures.js';

describe('property: retries and the dead letter queue', () => {
  it('a page is delivered once if failures < attempts, otherwise dead lettered once', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 1, max: 5000 }),
        fc.integer({ min: 1, max: 4 }),
        async (maxAttempts, failures, baseDelayMs, enqueueTimes) => {
          const clock = new ManualClock(T0);
          const inbox = new PagerInbox(() => clock.now());
          const flaky = new FlakyNotifier(inbox, failFirst(failures));
          const q = new MemoryDeliveryQueue(flaky, clock, { maxAttempts, baseDelayMs });
          const engine = new EscalationEngine(policyWithStep(5, 1));
          engine.start(incident());
          const [page] = engine.due(T0);
          if (!page) throw new Error('no page');
          for (let i = 0; i < enqueueTimes; i++) await q.enqueue(page);
          for (let i = 0; i < 40 && (q.pendingCount > 0 || i === 0); i++) {
            await q.drain();
            const next = q.nextRunAt();
            if (next !== undefined) clock.set(Math.max(clock.now(), next));
          }
          if (failures < maxAttempts) {
            expect(inbox.size).toBe(1);
            expect(q.deadLetters).toHaveLength(0);
            expect(flaky.attempts).toBe(failures + 1);
          } else {
            expect(inbox.size).toBe(0);
            expect(q.deadLetters).toHaveLength(1);
            expect(flaky.attempts).toBe(maxAttempts);
          }
          expect(q.stats.enqueued).toBe(1);
          expect(q.stats.duplicateEnqueues).toBe(enqueueTimes - 1);
        },
      ),
      { numRuns: 300 },
    );
  });
});
