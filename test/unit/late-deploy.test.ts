import { describe, expect, it } from 'vitest';
import { DetectionPipeline } from '../../src/detectors/pipeline.js';
import { fingerprint } from '../../src/detectors/fingerprint.js';
import { THRESHOLDS } from '../../src/detectors/rules.js';
import type { DeployEvent } from '../../src/domain/types.js';
import { IncidentStore } from '../../src/incidents/store.js';
import { decodePagerCode } from '../../src/pager/codes.js';
import { EscalationEngine, policyWithStep } from '../../src/paging/escalation.js';
import { runSimulation } from '../../src/sim/run.js';
import { MINUTE } from '../../src/util/clock.js';
import { T0, detection } from '../helpers/fixtures.js';

const LOOKBACK = THRESHOLDS.deployLookbackMs;

const deploy = (id: string, minute: number, service = 'checkout' as const): DeployEvent => ({
  id,
  kind: 'deploy',
  service,
  ts: T0 + minute * MINUTE + 1000,
  deployId: `dep-${id}`,
  version: 'v1.2.3',
});

const metric = (id: string, minute: number, value: number) => ({
  id,
  kind: 'metric' as const,
  service: 'checkout' as const,
  ts: T0 + minute * MINUTE + 1000,
  name: 'error_rate' as const,
  value,
});

describe('late deploy records in the pipeline', () => {
  it('keeps a deploy record for an already judged minute and hands it out once', () => {
    const p = new DetectionPipeline({ latenessMs: 0 });
    for (let m = 0; m < 6; m++) p.ingest(metric(`m${m}`, m, 0.01));
    p.close(T0 + 6 * MINUTE);
    expect(p.ingest(deploy('a', 2))).toBe('late_deploy');
    expect(p.stats).toMatchObject({ lateDeploys: 1, late: 0 });
    expect(p.evidence.pick(['a'])).toHaveLength(1);
    expect(p.takeLateDeploys().map((d) => d.id)).toEqual(['a']);
    expect(p.takeLateDeploys()).toEqual([]);
  });

  it('treats a second copy of a late deploy record as a duplicate', () => {
    const p = new DetectionPipeline({ latenessMs: 0 });
    for (let m = 0; m < 6; m++) p.ingest(metric(`m${m}`, m, 0.01));
    p.close(T0 + 6 * MINUTE);
    expect(p.ingest(deploy('a', 2))).toBe('late_deploy');
    expect(p.ingest(deploy('a', 2))).toBe('duplicate');
    expect(p.takeLateDeploys()).toHaveLength(1);
  });

  it('still rejects a deploy record too old to explain anything', () => {
    const p = new DetectionPipeline({ latenessMs: 0 });
    for (let m = 0; m < 40; m++) p.ingest(metric(`m${m}`, m, 0.01));
    p.close(T0 + 40 * MINUTE);
    expect(p.ingest(deploy('old', 5))).toBe('late');
    expect(p.takeLateDeploys()).toEqual([]);
  });

  it('turns later error buckets into a bad deploy once the late record is in', () => {
    const p = new DetectionPipeline({ latenessMs: 0 });
    p.ingest(metric('m0', 0, 0.01));
    p.ingest(metric('m1', 1, 0.3));
    p.ingest(metric('m2', 2, 0.3));
    expect(p.close(T0 + 3 * MINUTE).map((d) => d.kind)).toEqual(['error_burst']);
    expect(p.ingest(deploy('a', 0))).toBe('late_deploy');
    p.ingest(metric('m3', 3, 0.3));
    expect(p.close(T0 + 4 * MINUTE)).toEqual([
      expect.objectContaining({ kind: 'bad_deploy', scope: 'dep-a' }),
    ]);
  });
});

describe('time limited dedupe', () => {
  it('keeps memory bounded on a long stream and still catches recent duplicates', () => {
    const p = new DetectionPipeline({ latenessMs: 2 * MINUTE });
    const hours = 6;
    let peak = 0;
    for (let m = 0; m < hours * 60; m++) {
      for (let k = 0; k < 5; k++) p.ingest(metric(`m${m}-${k}`, m, 0.01));
      p.close(T0 + m * MINUTE);
      peak = Math.max(peak, p.dedupeSize);
    }
    const windowMin = p.dedupeWindowMs / MINUTE;
    // Five ids a minute for the window, plus the few open minutes not judged yet.
    expect(peak).toBeLessThanOrEqual(5 * (windowMin + 5));
    expect(peak).toBeLessThan(hours * 60 * 5);
    const last = hours * 60 - 1;
    expect(p.ingest(metric(`m${last}-0`, last, 0.01))).toBe('duplicate');
  });

  it('never forgets an id while its event could still be accepted', () => {
    const p = new DetectionPipeline({ latenessMs: 2 * MINUTE, dedupeWindowMs: 1 });
    // The floor wins over a too small setting.
    expect(p.dedupeWindowMs).toBeGreaterThanOrEqual(LOOKBACK + 2 * MINUTE);
  });
});

describe('linking a late deploy to an open error burst', () => {
  const burst = (overrides = {}) =>
    detection({
      service: 'checkout',
      kind: 'error_burst',
      scope: 'open',
      bucketStart: T0 + 4 * MINUTE,
      windowStart: T0 + 3 * MINUTE,
      peak: 0.12,
      evidenceIds: ['err-3', 'err-4'],
      ...overrides,
    });

  it('turns the burst into a bad deploy in place and cites the deploy', () => {
    const store = new IncidentStore();
    const { incident } = store.record(burst(), T0 + 7 * MINUTE);
    expect(incident.severity).toBe('P2');
    const linked = store.linkLateDeploy(deploy('a', 2), LOOKBACK, T0 + 9 * MINUTE);
    expect(linked?.id).toBe(incident.id);
    expect(linked).toMatchObject({
      kind: 'bad_deploy',
      scope: 'dep-a',
      severity: 'P1',
      relinked: { from: 'error_burst', deployId: 'dep-a', at: T0 + 9 * MINUTE },
    });
    expect(linked?.evidenceIds[0]).toBe('a');
    expect(linked?.fingerprint).toBe(
      fingerprint({ service: 'checkout', kind: 'bad_deploy', scope: 'dep-a' }),
    );
    expect(store.stats.relinked).toBe(1);

    // The next detection for that deploy folds into the same incident.
    const next = store.record(
      burst({ kind: 'bad_deploy', scope: 'dep-a', evidenceIds: ['a', 'err-5'] }),
      T0 + 10 * MINUTE,
    );
    expect(next).toMatchObject({ type: 'suppressed', incident: { id: incident.id } });
    expect(store.list()).toHaveLength(1);
  });

  it('leaves incidents alone when the deploy cannot be the cause', () => {
    const store = new IncidentStore();
    store.record(burst(), T0 + 7 * MINUTE);
    // After the incident opened.
    expect(store.linkLateDeploy(deploy('late', 8), LOOKBACK, T0 + 9 * MINUTE)).toBeUndefined();
    // Too long before the burst.
    expect(store.linkLateDeploy(deploy('old', -20), LOOKBACK, T0 + 9 * MINUTE)).toBeUndefined();
    // Another service.
    const other = { ...deploy('x', 2), service: 'search' as const };
    expect(store.linkLateDeploy(other, LOOKBACK, T0 + 9 * MINUTE)).toBeUndefined();
    expect(store.stats.relinked).toBe(0);
  });

  it('does not touch a resolved incident or a non error kind', () => {
    const store = new IncidentStore();
    const { incident } = store.record(burst(), T0 + 7 * MINUTE);
    store.resolve(incident.id, T0 + 8 * MINUTE);
    store.record(burst({ kind: 'latency_spike', peak: 900 }), T0 + 8 * MINUTE);
    expect(store.linkLateDeploy(deploy('a', 2), LOOKBACK, T0 + 9 * MINUTE)).toBeUndefined();
    expect(store.list().map((i) => i.kind)).toEqual(['error_burst', 'latency_spike']);
  });

  it('does not merge into a bad deploy incident that is already open', () => {
    const store = new IncidentStore();
    store.record(burst({ kind: 'bad_deploy', scope: 'dep-a' }), T0 + 6 * MINUTE);
    store.record(burst(), T0 + 7 * MINUTE);
    expect(store.linkLateDeploy(deploy('a', 2), LOOKBACK, T0 + 9 * MINUTE)).toBeUndefined();
  });
});

describe('escalation after a relink', () => {
  it('sends the new code on levels not paged yet and leaves sent pages alone', () => {
    const store = new IncidentStore();
    const engine = new EscalationEngine(policyWithStep(5));
    const { incident } = store.record(
      detection({ windowStart: T0, bucketStart: T0 + MINUTE, peak: 0.1 }),
      T0,
    );
    engine.start(incident);
    const [first] = engine.due(T0);
    store.linkLateDeploy(deploy('a', -1), LOOKBACK, T0 + MINUTE);
    engine.refresh(incident);
    const later = engine.due(T0 + 10 * MINUTE);
    expect(decodePagerCode(first?.code ?? '')).toMatchObject({ kind: 'error_burst', level: 1 });
    expect(later.map((p) => decodePagerCode(p.code))).toEqual([
      expect.objectContaining({ kind: 'bad_deploy', severity: 'P1', level: 2 }),
      expect.objectContaining({ kind: 'bad_deploy', severity: 'P1', level: 3 }),
    ]);
    expect(later.map((p) => p.pageId)).toEqual([`${incident.id}-L2`, `${incident.id}-L3`]);
  });
});

describe('end to end: deploy record arrives late (eval case E20)', () => {
  it('ends as one bad deploy incident with one first page and the relink on the timeline', async () => {
    const r = await runSimulation({ scenario: 'bad_deploy', seed: 6, deployDelayMs: 5 * MINUTE });
    expect(r.incidents).toHaveLength(1);
    const [i] = r.incidents;
    expect(i).toMatchObject({
      kind: 'bad_deploy',
      severity: 'P1',
      relinked: { from: 'error_burst' },
    });
    expect(i?.explanation).toMatchObject({ status: 'explained', rootCause: 'bad_deploy' });
    expect(r.timeline.filter((e) => e.type === 'relinked')).toHaveLength(1);
    const keys = r.inbox.map((e) => `${e.page.incidentId}/${e.page.level}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(r.inbox.filter((e) => e.page.level === 1)).toHaveLength(1);
    expect(r.stats).toMatchObject({ lateDeploys: 1, incidentsRelinked: 1 });
  });
});
