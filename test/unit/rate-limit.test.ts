import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { buildApp } from '../../src/server/app.js';
import { RateLimiter } from '../../src/server/rate-limit.js';
import { ShiftManager } from '../../src/server/shifts.js';

describe('rate limiter', () => {
  it('allows the limit per window, refuses the rest, and starts again after the window', () => {
    const l = new RateLimiter({ limit: 3, windowMs: 1000 });
    expect([1, 2, 3, 4].map(() => l.take('a', 0).allowed)).toEqual([true, true, true, false]);
    expect(l.take('a', 999)).toMatchObject({ allowed: false, remaining: 0, resetMs: 1 });
    expect(l.take('b', 999).allowed).toBe(true);
    expect(l.take('a', 1000)).toMatchObject({ allowed: true, remaining: 2, resetMs: 1000 });
  });

  it('rejects nonsense rules', () => {
    expect(() => new RateLimiter({ limit: 0, windowMs: 1000 })).toThrow();
    expect(() => new RateLimiter({ limit: 1, windowMs: 0 })).toThrow();
    expect(() => new RateLimiter({ limit: 1, windowMs: 1 }, 0)).toThrow();
  });

  it('never holds more keys than its bound', () => {
    const l = new RateLimiter({ limit: 1, windowMs: 60_000 }, 100);
    for (let i = 0; i < 5000; i++) l.take(`ip-${i}`, i);
    expect(l.size).toBeLessThanOrEqual(100);
  });

  it('property: no key ever gets more than the limit inside one window', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 1000 }),
        fc.array(fc.tuple(fc.constantFrom('a', 'b', 'c'), fc.integer({ min: 0, max: 200 })), {
          maxLength: 300,
        }),
        (limit, windowMs, steps) => {
          const l = new RateLimiter({ limit, windowMs });
          let t = 0;
          const allowed = new Map<string, number[]>();
          for (const [key, dt] of steps) {
            t += dt;
            if (l.take(key, t).allowed) allowed.set(key, [...(allowed.get(key) ?? []), t]);
          }
          // A window always starts at an allowed request, so rebuild the windows
          // from the allowed times and count inside each.
          for (const times of allowed.values()) {
            let start = times[0] ?? 0;
            let n = 0;
            for (const x of times) {
              if (x - start >= windowMs) {
                start = x;
                n = 0;
              }
              n++;
              expect(n).toBeLessThanOrEqual(limit);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('rate limits on the api', () => {
  const explainer = new GroundedExplainer({ timer: () => 0 });
  let clock = 0;
  const app = buildApp({
    logLevel: 'silent',
    explainer,
    manager: new ShiftManager({ explainer, realNow: () => clock }),
    webRoot: null,
    now: () => clock,
    trustProxy: 1,
    rateLimits: {
      newShifts: { limit: 2, windowMs: 60_000 },
      actions: { limit: 3, windowMs: 60_000 },
    },
  });
  afterAll(async () => {
    await app.close();
  });

  const start = (ip: string) =>
    app.inject({
      method: 'POST',
      url: '/api/shifts',
      headers: { 'x-forwarded-for': ip },
      payload: { scenario: 'baseline', seed: 1 },
    });

  it('limits new shifts per client address and says when to come back', async () => {
    expect((await start('203.0.113.7')).statusCode).toBe(201);
    const second = await start('203.0.113.7');
    expect(second.statusCode).toBe(201);
    expect(second.headers['ratelimit-remaining']).toBe('0');
    const third = await start('203.0.113.7');
    expect(third.statusCode).toBe(429);
    expect(third.headers['retry-after']).toBe('60');
    expect(third.json()).toEqual({ error: 'rate_limited', scope: 'new_shifts', retryAfterSec: 60 });
    // Another address is not affected.
    expect((await start('198.51.100.2')).statusCode).toBe(201);
    // Batch simulations share the same budget.
    const sim = await app.inject({
      method: 'POST',
      url: '/api/simulations',
      headers: { 'x-forwarded-for': '203.0.113.7' },
      payload: { scenario: 'baseline' },
    });
    expect(sim.statusCode).toBe(429);
    clock += 60_000;
    expect((await start('203.0.113.7')).statusCode).toBe(201);
  });

  it('uses only the hop added by the trusted proxy, so a forged header does not help', async () => {
    clock += 120_000;
    const forged = (fake: string) =>
      app.inject({
        method: 'POST',
        url: '/api/shifts',
        headers: { 'x-forwarded-for': `${fake}, 192.0.2.50` },
        payload: { scenario: 'baseline', seed: 1 },
      });
    expect((await forged('10.0.0.1')).statusCode).toBe(201);
    expect((await forged('10.0.0.2')).statusCode).toBe(201);
    expect((await forged('10.0.0.3')).statusCode).toBe(429);
  });

  it('limits ack, resolve and fast forward separately from new shifts', async () => {
    clock += 120_000;
    const created = await start('192.0.2.99');
    const { id } = created.json<{ id: string }>();
    const advance = () =>
      app.inject({
        method: 'POST',
        url: `/api/shifts/${id}/advance`,
        headers: { 'x-forwarded-for': '192.0.2.99' },
        payload: { minutes: 1 },
      });
    for (let i = 0; i < 3; i++) expect((await advance()).statusCode).toBe(200);
    const over = await advance();
    expect(over.statusCode).toBe(429);
    expect(over.json<{ scope: string }>().scope).toBe('actions');
    // Reads are not limited.
    const read = await app.inject({
      method: 'GET',
      url: `/api/shifts/${id}`,
      headers: { 'x-forwarded-for': '192.0.2.99' },
    });
    expect(read.statusCode).toBe(200);
  });

  it('ignores X-Forwarded-For when no proxy is trusted', async () => {
    const plain = buildApp({
      logLevel: 'silent',
      explainer,
      webRoot: null,
      rateLimits: {
        newShifts: { limit: 1, windowMs: 60_000 },
        actions: { limit: 1, windowMs: 60_000 },
      },
    });
    const go = (ip: string) =>
      plain.inject({
        method: 'POST',
        url: '/api/simulations',
        headers: { 'x-forwarded-for': ip },
        payload: { scenario: 'baseline' },
      });
    expect((await go('203.0.113.1')).statusCode).toBe(200);
    expect((await go('203.0.113.2')).statusCode).toBe(429);
    await plain.close();
  });
});
