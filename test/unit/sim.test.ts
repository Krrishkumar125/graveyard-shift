import { describe, expect, it } from 'vitest';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { runSimulation } from '../../src/sim/run.js';

describe('simulation', () => {
  it('is deterministic for the same options', async () => {
    const explainer = new GroundedExplainer({ timer: () => 0 });
    const opts = {
      explainer,
      scenario: 'error_burst' as const,
      seed: 9,
      chaos: { seed: 2, duplicateRate: 0.3, maxDelayMs: 30_000 },
    };
    expect(await runSimulation(opts)).toEqual(await runSimulation(opts));
  });

  it('escalates through all three levels when nobody answers', async () => {
    const r = await runSimulation({ scenario: 'latency_spike', seed: 1 });
    expect(r.inbox.map((e) => e.page.level)).toEqual([1, 2, 3]);
    const [l1, l2, l3] = r.inbox.map((e) => e.receivedAt);
    expect((l2 ?? 0) - (l1 ?? 0)).toBe(5 * 60_000);
    expect((l3 ?? 0) - (l2 ?? 0)).toBe(5 * 60_000);
  });

  it('stops at the primary when the page is acknowledged in time', async () => {
    const r = await runSimulation({ scenario: 'latency_spike', seed: 1, ackAfterMin: 2 });
    expect(r.inbox.map((e) => e.page.level)).toEqual([1]);
    expect(r.incidents[0]?.status).toBe('acknowledged');
  });

  it('does not page again when the stream is replayed after the incident is resolved', async () => {
    const r = await runSimulation({
      scenario: 'bad_deploy',
      seed: 5,
      ackAfterMin: 1,
      resolveAfterMin: 15,
      replays: 3,
    });
    expect(r.incidents).toHaveLength(1);
    expect(r.incidents[0]?.status).toBe('resolved');
    expect(r.inbox).toHaveLength(1);
    // Every replayed delivery is turned away: as a duplicate while its id is
    // still remembered, as late once its minute is older than the dedupe window.
    expect(r.stats.eventsAccepted).toBe(r.stats.eventsGenerated);
    expect(r.stats.duplicateEventsDropped + r.stats.lateEvents).toBe(r.stats.eventsGenerated * 3);
    expect(r.stats.incidentsRelinked).toBe(0);
  });

  it('opens a new incident if someone resolves it while the fault is still live', async () => {
    const r = await runSimulation({ scenario: 'bad_deploy', seed: 5, resolveAfterMin: 1 });
    expect(r.incidents.length).toBeGreaterThan(1);
    expect(new Set(r.incidents.map((i) => i.fingerprint)).size).toBe(1);
    expect(r.incidents.slice(0, -1).every((i) => i.status === 'resolved')).toBe(true);
  });

  it('retries a flaky carrier and still delivers every page once', async () => {
    const r = await runSimulation({ scenario: 'error_burst', seed: 2, carrierFailures: 3 });
    expect(r.stats.deliveryRetries).toBe(9);
    expect(r.stats.pagesDelivered).toBe(3);
    expect(r.deadLetters).toEqual([]);
  });

  it('dead letters pages when the carrier is down for good', async () => {
    const r = await runSimulation({ scenario: 'error_burst', seed: 2, carrierFailures: 99 });
    expect(r.inbox).toEqual([]);
    expect(r.deadLetters.map((d) => d.page.level)).toEqual([1, 2, 3]);
  });

  it('keeps a quiet night quiet', async () => {
    const r = await runSimulation({
      scenario: 'baseline',
      seed: 77,
      chaos: { seed: 1, duplicateRate: 1, maxDelayMs: 60_000 },
    });
    expect(r.incidents).toEqual([]);
    expect(r.inbox).toEqual([]);
  });
});
