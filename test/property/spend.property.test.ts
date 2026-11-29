import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SPEND_POLICY as P, MemorySpendLedger, SpendMeter } from '../../src/spend/meter.js';

const IST_OFFSET = 330 * 60_000;
const istDayKey = (ts: number): string => new Date(ts + IST_OFFSET).toISOString().slice(0, 10);
const istMonthKey = (ts: number): string => new Date(ts + IST_OFFSET).toISOString().slice(0, 7);

const call = fc.record({
  ts: fc.integer({ min: P.windowStart - 86_400_000, max: P.monthlyUntil + 86_400_000 }),
  worst: fc.double({ min: 0.0001, max: 1.5, noNaN: true }),
  /** Fraction of the worst case actually billed. */
  billed: fc.double({ min: 0, max: 1, noNaN: true }),
  fail: fc.boolean(),
});

describe('property: the spend cap holds', () => {
  it('no sequence of calls billed at or under their reservation breaks any cap', () => {
    fc.assert(
      fc.property(fc.array(call, { maxLength: 120 }), (calls) => {
        const ledger = new MemorySpendLedger();
        const meter = new SpendMeter(ledger);
        for (const c of [...calls].sort((a, b) => a.ts - b.ts)) {
          const r = meter.reserve(c.ts, c.worst);
          if (!r.ok) continue;
          if (c.fail) meter.release(r.reservation);
          else meter.commit(r.reservation, c.worst * c.billed);
        }
        const entries = ledger.between(-Infinity, Infinity);
        const sum = (xs: { usd: number }[]): number => xs.reduce((a, e) => a + e.usd, 0);
        const inWindow = entries.filter((e) => e.ts >= P.windowStart && e.ts < P.windowEnd);
        expect(sum(inWindow)).toBeLessThanOrEqual(P.windowCapUsd + 1e-9);
        expect(entries.every((e) => e.ts >= P.windowStart && e.ts < P.monthlyUntil)).toBe(true);

        const byDay = new Map<string, number>();
        const byMonth = new Map<string, number>();
        for (const e of entries) {
          byDay.set(
            istDayKey(e.ts) + (e.ts < P.windowEnd ? 'w' : 'm'),
            (byDay.get(istDayKey(e.ts) + (e.ts < P.windowEnd ? 'w' : 'm')) ?? 0) + e.usd,
          );
          if (e.ts >= P.windowEnd)
            byMonth.set(istMonthKey(e.ts), (byMonth.get(istMonthKey(e.ts)) ?? 0) + e.usd);
        }
        for (const [key, v] of byDay) {
          expect(v).toBeLessThanOrEqual(
            (key.endsWith('w') ? P.windowDailyCapUsd : P.monthlyDailyCapUsd) + 1e-9,
          );
        }
        for (const v of byMonth.values()) expect(v).toBeLessThanOrEqual(P.monthlyCapUsd + 1e-9);
      }),
      { numRuns: 400 },
    );
  });
});
