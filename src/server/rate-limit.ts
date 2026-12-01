export interface RateRule {
  /** Requests allowed per window for one key. */
  limit: number;
  windowMs: number;
}

export interface RateDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until the current window ends and the count starts again. */
  resetMs: number;
}

interface Window {
  start: number;
  count: number;
}

/**
 * Fixed window counter per key, for example per client address. Memory is
 * bounded: expired windows are swept when the table is full, and if every
 * key is still live the oldest one is dropped. Dropping a key can only let
 * that client in sooner, never lock anyone out.
 */
export class RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    readonly rule: RateRule,
    private readonly maxKeys = 10_000,
  ) {
    if (!Number.isInteger(rule.limit) || rule.limit < 1) throw new Error('limit must be >= 1');
    if (!(rule.windowMs > 0)) throw new Error('windowMs must be > 0');
    if (!Number.isInteger(maxKeys) || maxKeys < 1) throw new Error('maxKeys must be >= 1');
  }

  get size(): number {
    return this.windows.size;
  }

  take(key: string, now: number): RateDecision {
    let w = this.windows.get(key);
    if (!w || now - w.start >= this.rule.windowMs || now < w.start) {
      if (!w) this.makeRoom(now);
      w = { start: now, count: 0 };
      this.windows.delete(key);
      this.windows.set(key, w);
    }
    const resetMs = w.start + this.rule.windowMs - now;
    if (w.count >= this.rule.limit) {
      return { allowed: false, limit: this.rule.limit, remaining: 0, resetMs };
    }
    w.count++;
    return {
      allowed: true,
      limit: this.rule.limit,
      remaining: this.rule.limit - w.count,
      resetMs,
    };
  }

  private makeRoom(now: number): void {
    if (this.windows.size < this.maxKeys) return;
    for (const [key, w] of this.windows) {
      if (now - w.start >= this.rule.windowMs) this.windows.delete(key);
    }
    while (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next().value;
      if (oldest === undefined) break;
      this.windows.delete(oldest);
    }
  }
}
