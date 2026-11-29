import { describe, expect, it } from 'vitest';
import { DEFAULT_SPEND_POLICY, MemorySpendLedger, SpendMeter } from '../../src/spend/meter.js';

const IST = (y: number, m: number, d: number, h = 12, min = 0): number =>
  Date.UTC(y, m - 1, d, h, min) - 330 * 60_000;

describe('spend meter', () => {
  it('refuses before the window opens and after the end date', () => {
    const meter = new SpendMeter();
    expect(meter.reserve(IST(2026, 11, 20, 23, 59), 0.01)).toMatchObject({
      ok: false,
      reason: 'not_started',
    });
    expect(meter.reserve(IST(2027, 1, 30, 2, 30), 0.01)).toMatchObject({
      ok: false,
      reason: 'expired',
    });
    expect(meter.reserve(IST(2027, 1, 30, 2, 29), 0.01).ok).toBe(true);
  });

  it('rejects zero, negative and non finite amounts', () => {
    const meter = new SpendMeter();
    for (const v of [0, -1, Number.NaN, Infinity]) {
      expect(meter.reserve(IST(2026, 11, 25), v)).toMatchObject({
        ok: false,
        reason: 'invalid_amount',
      });
    }
  });

  it('enforces the per day cap inside the build window', () => {
    const meter = new SpendMeter();
    const day = IST(2026, 11, 25, 9);
    const r = meter.reserve(day, 0.9);
    if (!r.ok) throw new Error('should reserve');
    meter.commit(r.reservation, 0.9);
    expect(meter.reserve(day + 3_600_000, 0.2)).toMatchObject({ ok: false, reason: 'daily_cap' });
    expect(meter.reserve(IST(2026, 11, 26, 0, 1), 0.2).ok).toBe(true);
  });

  it('enforces the USD 5 total for the build window', () => {
    const meter = new SpendMeter();
    for (let d = 21; d <= 25; d++) {
      const r = meter.reserve(IST(2026, 11, d), 1);
      if (!r.ok) throw new Error(`day ${d} should reserve`);
      meter.commit(r.reservation, 1);
    }
    expect(meter.reserve(IST(2026, 11, 26), 0.01)).toMatchObject({
      ok: false,
      reason: 'window_cap',
      remainingUsd: 0,
    });
  });

  it('switches to USD 2 a month after the window and resets each month', () => {
    const meter = new SpendMeter(new MemorySpendLedger(), {
      ...DEFAULT_SPEND_POLICY,
      monthlyDailyCapUsd: 5,
    });
    const r = meter.reserve(IST(2026, 12, 10), 2);
    if (!r.ok) throw new Error('should reserve');
    meter.commit(r.reservation, 2);
    expect(meter.reserve(IST(2026, 12, 20), 0.01)).toMatchObject({
      ok: false,
      reason: 'monthly_cap',
    });
    expect(meter.reserve(IST(2027, 1, 1, 0, 1), 1.5).ok).toBe(true);
  });

  it('counts outstanding reservations and frees them on release', () => {
    const meter = new SpendMeter();
    const now = IST(2026, 11, 25);
    const a = meter.reserve(now, 0.6);
    expect(meter.reserve(now, 0.6)).toMatchObject({ ok: false, reason: 'daily_cap' });
    if (!a.ok) throw new Error('should reserve');
    meter.release(a.reservation);
    expect(meter.reserve(now, 0.6).ok).toBe(true);
  });

  it('records the real cost on commit and refuses a double commit', () => {
    const ledger = new MemorySpendLedger();
    const meter = new SpendMeter(ledger);
    const now = IST(2026, 11, 25);
    const r = meter.reserve(now, 0.5);
    if (!r.ok) throw new Error('should reserve');
    meter.commit(r.reservation, 0.02);
    expect(ledger.between(0, Infinity)).toEqual([expect.objectContaining({ usd: 0.02 })]);
    expect(() => {
      meter.commit(r.reservation, 0.02);
    }).toThrow(/settled/);
    expect(meter.summary(now)).toMatchObject({ phase: 'window' });
    expect(meter.remaining(now)).toBeCloseTo(0.98);
  });
});
