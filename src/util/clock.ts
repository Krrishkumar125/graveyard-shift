export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** A clock the simulation and tests move by hand. */
export class ManualClock implements Clock {
  constructor(private current: number) {}

  now(): number {
    return this.current;
  }

  set(ts: number): void {
    if (ts < this.current) throw new Error('ManualClock cannot move backwards');
    this.current = ts;
  }

  advance(ms: number): void {
    this.set(this.current + ms);
  }
}

export const MINUTE = 60_000;

export function minuteBucket(ts: number): number {
  return Math.floor(ts / MINUTE) * MINUTE;
}
