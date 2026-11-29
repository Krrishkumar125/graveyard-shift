import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig, modelSettings } from '../../src/config.js';
import { buildApp } from '../../src/server/app.js';

const app = buildApp({ logLevel: 'silent', version: 'test', webRoot: null });
afterAll(() => app.close());

describe('http api', () => {
  it('answers the health check', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', version: 'test', explainer: 'local' });
  });

  it('lists the scenarios', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/scenarios' });
    expect(res.json<{ kind: string }[]>().map((s) => s.kind)).toEqual([
      'baseline',
      'latency_spike',
      'error_burst',
      'queue_backlog',
      'bad_deploy',
    ]);
  });

  it('runs a simulation with chaos and replays and still pages once per level', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/simulations',
      payload: {
        scenario: 'bad_deploy',
        seed: 3,
        chaos: { duplicateRate: 0.5 },
        replays: 2,
        ackAfterMin: 2,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      stats: { incidentsOpened: number; inboxPages: number; duplicateEventsDropped: number };
    }>();
    expect(body.stats.incidentsOpened).toBe(1);
    expect(body.stats.inboxPages).toBe(1);
    expect(body.stats.duplicateEventsDropped).toBeGreaterThan(0);
  });

  it('rejects bad input with a 400', async () => {
    const bad = [
      { scenario: 'meteor' },
      { scenario: 'baseline', replays: 99 },
      { scenario: 'baseline', extra: 1 },
    ];
    for (const payload of bad) {
      const res = await app.inject({ method: 'POST', url: '/api/simulations', payload });
      expect(res.statusCode).toBe(400);
    }
  });
});

describe('config', () => {
  it('uses safe defaults and treats empty strings as unset', () => {
    expect(loadConfig({ PORT: '', HOST: '' })).toMatchObject({
      PORT: 3000,
      HOST: '127.0.0.1',
      ESCALATE_AFTER_MINUTES: 5,
    });
  });

  it('rejects nonsense', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow();
    expect(() => loadConfig({ REDIS_URL: 'not a url' })).toThrow();
  });
});

describe('model settings', () => {
  const full = {
    EXPLAINER: 'model',
    MODEL_BASE_URL: 'https://model.invalid/v1',
    MODEL_NAME: 'm',
    MODEL_API_KEY: 'placeholder-value',
    MODEL_INPUT_USD_PER_MTOK: '1',
    MODEL_OUTPUT_USD_PER_MTOK: '2',
  };

  it('stays on the local explainer by default', () => {
    expect(modelSettings(loadConfig({}))).toBeNull();
  });

  it('stays local when any model value is missing', () => {
    expect(modelSettings(loadConfig({ ...full, MODEL_API_KEY: '' }))).toBeNull();
  });

  it('returns settings only when fully configured', () => {
    expect(modelSettings(loadConfig(full))).toMatchObject({
      model: 'm',
      inputUsdPerMTok: 1,
      outputUsdPerMTok: 2,
    });
  });
});
