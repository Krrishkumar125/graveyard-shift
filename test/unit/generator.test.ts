import { describe, expect, it } from 'vitest';
import { TelemetryEventSchema } from '../../src/domain/types.js';
import { DEFAULT_START_TS, generate } from '../../src/generator/generate.js';
import { SCENARIOS, SCENARIO_KINDS } from '../../src/generator/scenarios.js';
import { THRESHOLDS } from '../../src/detectors/rules.js';

describe('synthetic generator', () => {
  it.each(SCENARIO_KINDS)('%s is deterministic for a seed', (scenario) => {
    expect(generate({ scenario, seed: 11 })).toEqual(generate({ scenario, seed: 11 }));
  });

  it('changes values when the seed changes', () => {
    expect(generate({ scenario: 'error_burst', seed: 1 })).not.toEqual(
      generate({ scenario: 'error_burst', seed: 2 }),
    );
  });

  it.each(SCENARIO_KINDS)('%s produces valid, unique, time ordered events', (scenario) => {
    const events = generate({ scenario, seed: 5 });
    for (const e of events) expect(TelemetryEventSchema.safeParse(e).success).toBe(true);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    for (let i = 1; i < events.length; i++) {
      expect(events[i]?.ts).toBeGreaterThanOrEqual(events[i - 1]?.ts ?? 0);
    }
    expect(events[0]?.ts).toBeGreaterThanOrEqual(DEFAULT_START_TS - 60_000);
  });

  it('only emits a deploy for the bad deploy scenario', () => {
    for (const scenario of SCENARIO_KINDS) {
      const deploys = generate({ scenario, seed: 3 }).filter((e) => e.kind === 'deploy');
      expect(deploys.length).toBe(scenario === 'bad_deploy' ? 1 : 0);
    }
  });

  it('keeps baseline noise under every detector threshold', () => {
    for (let seed = 0; seed < 50; seed++) {
      for (const e of generate({ scenario: 'baseline', seed })) {
        if (e.kind !== 'metric') continue;
        if (e.name === 'latency_p95_ms') expect(e.value).toBeLessThan(THRESHOLDS.latencyP95Ms);
        if (e.name === 'error_rate') expect(e.value).toBeLessThan(THRESHOLDS.errorRate);
        if (e.name === 'queue_depth') expect(e.value).toBeLessThan(THRESHOLDS.queueDepth);
      }
    }
  });

  it('honours duration overrides', () => {
    const events = generate({ scenario: 'baseline', seed: 1, overrides: { durationMin: 3 } });
    expect(events.filter((e) => e.kind === 'metric')).toHaveLength(9);
    expect(SCENARIOS.baseline.durationMin).toBe(40);
  });

  it('uses only synthetic services and no personal data fields', () => {
    const text = JSON.stringify(generate({ scenario: 'bad_deploy', seed: 8 }));
    expect(text).not.toMatch(/@|\+91|password|token/i);
  });
});
