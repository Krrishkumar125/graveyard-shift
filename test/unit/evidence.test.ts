import { describe, expect, it } from 'vitest';
import { EvidenceStore } from '../../src/evidence/store.js';
import type { TelemetryEvent } from '../../src/domain/types.js';
import { T0 } from '../helpers/fixtures.js';

const ev = (id: string, ts: number): TelemetryEvent => ({
  id,
  kind: 'metric',
  service: 'search',
  ts,
  name: 'latency_p95_ms',
  value: 100,
});

describe('evidence store', () => {
  it('returns held events oldest first and skips unknown ids', () => {
    const store = new EvidenceStore();
    store.add(ev('b', T0 + 2));
    store.add(ev('a', T0 + 1));
    expect(store.pick(['b', 'zzz', 'a', 'a']).map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('ignores a second add of the same id', () => {
    const store = new EvidenceStore();
    store.add(ev('a', T0));
    store.add({ ...ev('a', T0), value: 999 } as TelemetryEvent);
    expect(store.size).toBe(1);
    expect(store.get('a')).toMatchObject({ value: 100 });
  });

  it('evicts the oldest event once full', () => {
    const store = new EvidenceStore(2);
    store.add(ev('a', T0));
    store.add(ev('b', T0));
    store.add(ev('c', T0));
    expect(store.get('a')).toBeUndefined();
    expect(store.size).toBe(2);
  });

  it('rejects a zero limit', () => {
    expect(() => new EvidenceStore(0)).toThrow();
  });
});
