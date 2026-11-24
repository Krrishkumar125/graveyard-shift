import { describe, expect, it } from 'vitest';
import { fingerprint } from '../../src/detectors/fingerprint.js';
import { severityFor } from '../../src/detectors/severity.js';
import { IncidentStore } from '../../src/incidents/store.js';
import { T0, detection } from '../helpers/fixtures.js';

describe('fingerprint', () => {
  it('is stable and depends on service, kind and scope only', () => {
    const a = fingerprint(detection());
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprint(detection({ peak: 0.9, bucketStart: T0 + 1 }))).toBe(a);
    expect(fingerprint(detection({ service: 'ledger' }))).not.toBe(a);
    expect(fingerprint(detection({ kind: 'bad_deploy', scope: 'dep-1' }))).not.toBe(
      fingerprint(detection({ kind: 'bad_deploy', scope: 'dep-2' })),
    );
  });
});

describe('severity rules', () => {
  it.each([
    ['bad_deploy', 0.01, 'P1'],
    ['error_burst', 0.2, 'P1'],
    ['error_burst', 0.19, 'P2'],
    ['latency_spike', 1200, 'P2'],
    ['latency_spike', 800, 'P3'],
    ['queue_backlog', 500, 'P2'],
    ['queue_backlog', 260, 'P3'],
  ] as const)('%s with peak %d is %s', (kind, peak, expected) => {
    expect(severityFor({ kind, peak })).toBe(expected);
  });
});

describe('incident store', () => {
  it('opens one incident and folds repeats into it', () => {
    const store = new IncidentStore();
    const first = store.record(detection(), T0);
    expect(first.type).toBe('opened');
    const again = store.record(detection({ peak: 0.5, evidenceIds: ['e1', 'e2'] }), T0 + 1);
    expect(again.type).toBe('suppressed');
    expect(store.list()).toHaveLength(1);
    expect(again.incident).toMatchObject({
      suppressedDetections: 1,
      peak: 0.5,
      evidenceIds: ['e1', 'e2'],
    });
    expect(store.stats).toMatchObject({ opened: 1, suppressed: 1 });
  });

  it('keeps severity from the opening detection', () => {
    const store = new IncidentStore();
    store.record(detection({ peak: 0.1 }), T0);
    const after = store.record(detection({ peak: 0.9 }), T0 + 1);
    expect(after.incident.severity).toBe('P2');
  });

  it('still suppresses while acknowledged', () => {
    const store = new IncidentStore();
    const { incident } = store.record(detection(), T0);
    store.acknowledge(incident.id, T0 + 1);
    expect(store.record(detection(), T0 + 2).type).toBe('suppressed');
  });

  it('opens a fresh incident after the old one is resolved', () => {
    const store = new IncidentStore();
    const { incident } = store.record(detection(), T0);
    store.resolve(incident.id, T0 + 1);
    const next = store.record(detection(), T0 + 2);
    expect(next.type).toBe('opened');
    expect(next.incident.id).not.toBe(incident.id);
    expect(next.incident.seq).toBe(2);
  });

  it('treats ack and resolve as idempotent', () => {
    const store = new IncidentStore();
    const { incident } = store.record(detection(), T0);
    store.acknowledge(incident.id, T0 + 1);
    store.acknowledge(incident.id, T0 + 5);
    store.resolve(incident.id, T0 + 6);
    store.resolve(incident.id, T0 + 9);
    expect(store.get(incident.id)).toMatchObject({ acknowledgedAt: T0 + 1, resolvedAt: T0 + 6 });
    expect(store.stats).toMatchObject({ acknowledged: 1, resolved: 1 });
  });

  it('refuses unknown incident ids', () => {
    expect(() => new IncidentStore().acknowledge('nope', T0)).toThrow(/unknown incident/);
  });
});
