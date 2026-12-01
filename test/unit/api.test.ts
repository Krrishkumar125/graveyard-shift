import { afterAll, describe, expect, it } from 'vitest';
import { GroundedExplainer } from '../../src/explainer/grounded.js';
import { SqliteRepository } from '../../src/persistence/sqlite.js';
import { buildApp } from '../../src/server/app.js';
import { ShiftManager } from '../../src/server/shifts.js';

interface Snap {
  id: string;
  now: number;
  incidents: { id: string; status: string; explanation?: { status: string } }[];
  inbox: { page: { code: string; level: number } }[];
}

const repo = new SqliteRepository(':memory:');
const explainer = new GroundedExplainer({ timer: () => 0 });
const manager = new ShiftManager({ explainer, repo, realNow: () => 0 });
const app = buildApp({
  logLevel: 'silent',
  repo,
  explainer,
  manager,
  webRoot: null,
  now: () => Date.UTC(2026, 10, 30),
});
afterAll(async () => {
  await app.close();
  repo.close();
});

describe('live shift api', () => {
  it('starts a shift, pages, takes an ack and a resolve, and keeps history', async () => {
    const start = await app.inject({
      method: 'POST',
      url: '/api/shifts',
      payload: { scenario: 'bad_deploy', seed: 9 },
    });
    expect(start.statusCode).toBe(201);
    const { id } = start.json<Snap>();

    const ff = await app.inject({
      method: 'POST',
      url: `/api/shifts/${id}/advance`,
      payload: { minutes: 20 },
    });
    const snap = ff.json<Snap>();
    expect(snap.inbox[0]?.page.code).toMatch(/^911\*666\*03\*\d{4}\*1$/);
    const incident = snap.incidents[0];
    if (!incident) throw new Error('no incident');
    expect(incident.explanation?.status).toBe('explained');

    const ack = await app.inject({
      method: 'POST',
      url: `/api/shifts/${id}/incidents/${incident.id}/ack`,
    });
    expect(ack.json<Snap>().incidents[0]?.status).toBe('acknowledged');
    const res = await app.inject({
      method: 'POST',
      url: `/api/shifts/${id}/incidents/${incident.id}/resolve`,
    });
    expect(res.json<Snap>().incidents[0]?.status).toBe('resolved');

    const history = await app.inject({ method: 'GET', url: '/api/history' });
    expect(history.json<{ id: string }[]>().map((h) => h.id)).toContain(id);
    const stored = await app.inject({ method: 'GET', url: `/api/history/${id}` });
    expect(stored.json<{ incidents: { status: string }[] }>().incidents[0]?.status).toBe(
      'resolved',
    );
  });

  it('returns 404 for unknown shifts and incidents and 400 for bad ids or bodies', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await app.inject({ method: 'GET', url: `/api/shifts/${missing}` })).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'GET', url: `/api/history/${missing}` })).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'GET', url: '/api/shifts/not-a-uuid' })).statusCode).toBe(
      400,
    );
    const start = await app.inject({
      method: 'POST',
      url: '/api/shifts',
      payload: { scenario: 'baseline' },
    });
    const { id } = start.json<Snap>();
    expect(
      (await app.inject({ method: 'POST', url: `/api/shifts/${id}/incidents/inc-00000000-1/ack` }))
        .statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: `/api/shifts/${id}/incidents/drop-table/ack` }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/shifts/${id}/advance`,
          payload: { minutes: 999 },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/shifts',
          payload: { scenario: 'baseline', speed: 0 },
        })
      ).statusCode,
    ).toBe(400);
  });

  it('links a late deploy record back on a live shift with a slow deploy feed', async () => {
    const start = await app.inject({
      method: 'POST',
      url: '/api/shifts',
      payload: { scenario: 'bad_deploy', seed: 6, deployDelaySec: 300 },
    });
    expect(start.statusCode).toBe(201);
    const { id } = start.json<Snap>();
    const ff = await app.inject({
      method: 'POST',
      url: `/api/shifts/${id}/advance`,
      payload: { minutes: 30 },
    });
    const snap = ff.json<
      Snap & {
        incidents: { kind: string; relinked?: { from: string } }[];
        timeline: { type: string }[];
      }
    >();
    expect(snap.incidents).toHaveLength(1);
    expect(snap.incidents[0]).toMatchObject({
      kind: 'bad_deploy',
      relinked: { from: 'error_burst' },
    });
    expect(snap.timeline.some((e) => e.type === 'relinked')).toBe(true);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/shifts',
      payload: { scenario: 'bad_deploy', deployDelaySec: 601 },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('serves the codebook and the spend status', async () => {
    const codebook = await app.inject({ method: 'GET', url: '/api/codebook' });
    expect(codebook.json()).toMatchObject({
      format: 'SEV*KIND*SVC*NNNN*L',
      kind: { bad_deploy: '666' },
    });
    const spend = await app.inject({ method: 'GET', url: '/api/spend' });
    expect(spend.json()).toMatchObject({ explainer: 'local', phase: 'window', remainingUsd: 1 });
  });
});
