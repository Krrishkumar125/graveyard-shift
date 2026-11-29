import { randomUUID } from 'node:crypto';

/**
 * Hard spend cap for model calls. Every call reserves its worst case cost
 * first; the reservation is refused if it could push any active cap over the
 * line. Committed costs go to a ledger so the caps survive restarts when the
 * ledger is persistent.
 */

const IST_OFFSET_MS = 330 * 60_000;

export interface SpendPolicy {
  /** Build window, epoch ms, end exclusive. */
  windowStart: number;
  windowEnd: number;
  windowCapUsd: number;
  windowDailyCapUsd: number;
  /** After the window: a cap per calendar month (IST) until this time. */
  monthlyCapUsd: number;
  monthlyDailyCapUsd: number;
  monthlyUntil: number;
}

/** 21 Nov 2026 00:00 IST to 6 Dec 2026 end of day IST: USD 5. Then USD 2 a month until 30 Jan 2027 02:30 IST. */
export const DEFAULT_SPEND_POLICY: SpendPolicy = {
  windowStart: Date.UTC(2026, 10, 20, 18, 30),
  windowEnd: Date.UTC(2026, 11, 6, 18, 30),
  windowCapUsd: 5,
  windowDailyCapUsd: 1,
  monthlyCapUsd: 2,
  monthlyDailyCapUsd: 0.25,
  monthlyUntil: Date.UTC(2027, 0, 29, 21, 0),
};

export interface SpendEntry {
  id: string;
  ts: number;
  usd: number;
  note: string;
}

export interface SpendLedger {
  append(entry: SpendEntry): void;
  /** Entries with ts in [from, to). */
  between(from: number, to: number): SpendEntry[];
}

export class MemorySpendLedger implements SpendLedger {
  private readonly entries: SpendEntry[] = [];

  append(entry: SpendEntry): void {
    this.entries.push(entry);
  }

  between(from: number, to: number): SpendEntry[] {
    return this.entries.filter((e) => e.ts >= from && e.ts < to);
  }
}

export type RefusalReason =
  'invalid_amount' | 'not_started' | 'expired' | 'window_cap' | 'monthly_cap' | 'daily_cap';

export interface Reservation {
  id: string;
  ts: number;
  usd: number;
}

export type ReserveResult =
  | { ok: true; reservation: Reservation }
  | { ok: false; reason: RefusalReason; remainingUsd: number };

interface Period {
  from: number;
  to: number;
  cap: number;
  reason: RefusalReason;
}

export interface SpendSummary {
  phase: 'not_started' | 'window' | 'monthly' | 'expired';
  remainingUsd: number;
  periods: { reason: RefusalReason; from: number; to: number; capUsd: number; spentUsd: number }[];
}

const CENT_EPSILON = 1e-9;

export class SpendMeter {
  private readonly held = new Map<string, Reservation>();

  constructor(
    private readonly ledger: SpendLedger = new MemorySpendLedger(),
    private readonly policy: SpendPolicy = DEFAULT_SPEND_POLICY,
  ) {}

  reserve(now: number, worstCaseUsd: number): ReserveResult {
    if (!Number.isFinite(worstCaseUsd) || worstCaseUsd <= 0) {
      return { ok: false, reason: 'invalid_amount', remainingUsd: this.remaining(now) };
    }
    const periods = this.periods(now);
    if (periods === 'not_started' || periods === 'expired') {
      return { ok: false, reason: periods, remainingUsd: 0 };
    }
    for (const p of periods) {
      if (this.spent(p) + worstCaseUsd > p.cap + CENT_EPSILON) {
        return { ok: false, reason: p.reason, remainingUsd: this.remaining(now) };
      }
    }
    // A random id, so ledger rows from an earlier process run never collide with new ones.
    const reservation = { id: randomUUID(), ts: now, usd: worstCaseUsd };
    this.held.set(reservation.id, reservation);
    return { ok: true, reservation };
  }

  /** Record what the call really cost. The reservation is released. */
  commit(reservation: Reservation, actualUsd: number, note = 'model call'): void {
    if (!this.held.delete(reservation.id))
      throw new Error(`unknown or settled reservation ${reservation.id}`);
    const usd = Number.isFinite(actualUsd) && actualUsd > 0 ? actualUsd : 0;
    if (usd > 0) this.ledger.append({ id: reservation.id, ts: reservation.ts, usd, note });
  }

  release(reservation: Reservation): void {
    this.held.delete(reservation.id);
  }

  remaining(now: number): number {
    const periods = this.periods(now);
    if (periods === 'not_started' || periods === 'expired') return 0;
    return Math.max(0, Math.min(...periods.map((p) => p.cap - this.spent(p))));
  }

  summary(now: number): SpendSummary {
    const periods = this.periods(now);
    if (periods === 'not_started' || periods === 'expired')
      return { phase: periods, remainingUsd: 0, periods: [] };
    return {
      phase: now < this.policy.windowEnd ? 'window' : 'monthly',
      remainingUsd: this.remaining(now),
      periods: periods.map((p) => ({
        reason: p.reason,
        from: p.from,
        to: p.to,
        capUsd: p.cap,
        spentUsd: this.spent(p),
      })),
    };
  }

  private spent(p: Period): number {
    const committed = this.ledger.between(p.from, p.to).reduce((sum, e) => sum + e.usd, 0);
    let pending = 0;
    for (const r of this.held.values()) if (r.ts >= p.from && r.ts < p.to) pending += r.usd;
    return committed + pending;
  }

  private periods(now: number): Period[] | 'not_started' | 'expired' {
    const pol = this.policy;
    if (now < pol.windowStart) return 'not_started';
    if (now >= pol.monthlyUntil) return 'expired';
    const day = istDay(now);
    if (now < pol.windowEnd) {
      return [
        { from: pol.windowStart, to: pol.windowEnd, cap: pol.windowCapUsd, reason: 'window_cap' },
        {
          from: Math.max(day.from, pol.windowStart),
          to: Math.min(day.to, pol.windowEnd),
          cap: pol.windowDailyCapUsd,
          reason: 'daily_cap',
        },
      ];
    }
    const month = istMonth(now);
    return [
      {
        from: Math.max(month.from, pol.windowEnd),
        to: Math.min(month.to, pol.monthlyUntil),
        cap: pol.monthlyCapUsd,
        reason: 'monthly_cap',
      },
      {
        from: Math.max(day.from, pol.windowEnd),
        to: Math.min(day.to, pol.monthlyUntil),
        cap: pol.monthlyDailyCapUsd,
        reason: 'daily_cap',
      },
    ];
  }
}

function istDay(ts: number): { from: number; to: number } {
  const local = ts + IST_OFFSET_MS;
  const from = local - (((local % 86_400_000) + 86_400_000) % 86_400_000) - IST_OFFSET_MS;
  return { from, to: from + 86_400_000 };
}

function istMonth(ts: number): { from: number; to: number } {
  const d = new Date(ts + IST_OFFSET_MS);
  const from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - IST_OFFSET_MS;
  const to = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - IST_OFFSET_MS;
  return { from, to };
}
