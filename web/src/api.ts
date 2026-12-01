import type { LiveSnapshot, ShiftSettings, SpendStatus } from './types.js';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfterSec?: number,
  ) {
    super(
      status === 429
        ? `Too many requests from this address. Try again in ${retryAfterSec ?? 60} s.`
        : `${status} ${code}`,
    );
  }
}

export interface Api {
  startShift(settings: ShiftSettings): Promise<LiveSnapshot>;
  getShift(id: string): Promise<LiveSnapshot>;
  acknowledge(id: string, incidentId: string): Promise<LiveSnapshot>;
  resolve(id: string, incidentId: string): Promise<LiveSnapshot>;
  fastForward(id: string, minutes: number): Promise<LiveSnapshot>;
  spend(): Promise<SpendStatus>;
}

async function call<T>(
  fetchImpl: typeof fetch,
  method: 'GET' | 'POST',
  url: string,
  body?: unknown,
): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetchImpl(url, init);
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; retryAfterSec?: number };
    throw new ApiError(res.status, err.error ?? 'request_failed', err.retryAfterSec);
  }
  return (await res.json()) as T;
}

/** Turns the form settings into the request body the server expects. */
export function shiftRequest(s: ShiftSettings): Record<string, unknown> {
  return {
    scenario: s.scenario,
    seed: s.seed,
    speed: s.speed,
    ...(s.messyNetwork
      ? { chaos: { seed: s.seed, duplicateRate: 0.3, maxDelaySec: 60 }, replays: 1 }
      : {}),
    ...(s.flakyCarrier ? { carrierFailures: 2 } : {}),
    ...(s.dropLogs ? { dropLogs: true } : {}),
    ...(s.slowDeployFeed ? { deployDelaySec: 300 } : {}),
  };
}

export function createApi(fetchImpl: typeof fetch = (...args) => fetch(...args)): Api {
  const shift = (id: string): string => `/api/shifts/${encodeURIComponent(id)}`;
  return {
    startShift: (s) => call(fetchImpl, 'POST', '/api/shifts', shiftRequest(s)),
    getShift: (id) => call(fetchImpl, 'GET', shift(id)),
    acknowledge: (id, inc) =>
      call(fetchImpl, 'POST', `${shift(id)}/incidents/${encodeURIComponent(inc)}/ack`),
    resolve: (id, inc) =>
      call(fetchImpl, 'POST', `${shift(id)}/incidents/${encodeURIComponent(inc)}/resolve`),
    fastForward: (id, minutes) => call(fetchImpl, 'POST', `${shift(id)}/advance`, { minutes }),
    spend: () => call(fetchImpl, 'GET', '/api/spend'),
  };
}
