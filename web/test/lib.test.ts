import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createApi, shiftRequest } from '../src/api.js';
import { beepPattern, patternLength } from '../src/lib/beep.js';
import { clock, explainCode } from '../src/lib/format.js';
import { encodePagerCode } from '../../src/pager/codes.js';
import { INCIDENT_KINDS, SERVICES } from '../../src/domain/types.js';

describe('beep patterns', () => {
  it('beeps more, higher and faster as severity rises', () => {
    const p1 = beepPattern('P1');
    const p2 = beepPattern('P2');
    const p3 = beepPattern('P3');
    expect(p1.count).toBeGreaterThan(p2.count);
    expect(p2.count).toBeGreaterThan(p3.count);
    expect(p1.frequency).toBeGreaterThan(p2.frequency);
    for (const p of [p1, p2, p3]) expect(patternLength(p)).toBeLessThan(1000);
  });
});

describe('codebook legend', () => {
  it('splits every valid code into five labelled parts that rebuild the code', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('P1' as const, 'P2' as const, 'P3' as const),
        fc.constantFrom(...INCIDENT_KINDS),
        fc.constantFrom(...SERVICES),
        fc.nat(9999),
        fc.integer({ min: 1, max: 9 }),
        (severity, kind, service, seq, level) => {
          const code = encodePagerCode({ severity, kind, service, seq, level });
          const segs = explainCode(code);
          expect(segs?.map((s) => s.digits).join('*')).toBe(code);
          expect(segs?.map((s) => s.role)).toEqual([
            'severity',
            'kind',
            'service',
            'incident',
            'level',
          ]);
        },
      ),
    );
  });

  it('rejects anything that is not a pager code', () => {
    expect(explainCode('NO PAGES')).toBeNull();
    expect(explainCode('999*666*03*0001*1')).toBeNull();
  });

  it('formats the shift clock in UTC', () => {
    expect(clock(Date.UTC(2026, 9, 31, 23, 16, 5))).toBe('23:16:05');
  });
});

const href = (u: RequestInfo | URL): string =>
  typeof u === 'string' ? u : u instanceof URL ? u.href : u.url;

describe('api client', () => {
  it('maps the form to the request body', () => {
    const base = { scenario: 'error_burst' as const, seed: 7, speed: 60 };
    expect(
      shiftRequest({
        ...base,
        messyNetwork: false,
        flakyCarrier: false,
        dropLogs: false,
        slowDeployFeed: false,
      }),
    ).toEqual(base);
    expect(
      shiftRequest({
        ...base,
        messyNetwork: true,
        flakyCarrier: true,
        dropLogs: true,
        slowDeployFeed: true,
      }),
    ).toEqual({
      ...base,
      chaos: { seed: 7, duplicateRate: 0.3, maxDelaySec: 60 },
      replays: 1,
      carrierFailures: 2,
      dropLogs: true,
      deployDelaySec: 300,
    });
  });

  it('calls the right routes and surfaces server errors', async () => {
    const fetchImpl = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        href(url).includes('missing')
          ? new Response(JSON.stringify({ error: 'shift_not_found' }), { status: 404 })
          : new Response('{}', { status: 200 }),
      ),
    );
    const api = createApi(fetchImpl);
    await api.acknowledge('abc', 'inc-1');
    await api.fastForward('abc', 5);
    expect(fetchImpl.mock.calls.map(([u, i]) => `${i?.method ?? ''} ${href(u)}`)).toEqual([
      'POST /api/shifts/abc/incidents/inc-1/ack',
      'POST /api/shifts/abc/advance',
    ]);
    await expect(api.getShift('missing')).rejects.toMatchObject({
      status: 404,
      code: 'shift_not_found',
    });
  });

  it('turns a rate limit answer into a plain message with the wait', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: 'rate_limited', retryAfterSec: 42 }), {
          status: 429,
        }),
      ),
    );
    const api = createApi(fetchImpl);
    await expect(api.getShift('abc')).rejects.toMatchObject({
      status: 429,
      code: 'rate_limited',
      retryAfterSec: 42,
      message: 'Too many requests from this address. Try again in 42 s.',
    });
  });
});
