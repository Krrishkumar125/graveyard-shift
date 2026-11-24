import { describe, expect, it } from 'vitest';
import type { DeployEvent } from '../../src/domain/types.js';
import { THRESHOLDS, evaluate } from '../../src/detectors/rules.js';
import { MINUTE } from '../../src/util/clock.js';
import { T0, bucket } from '../helpers/fixtures.js';

const deploy = (minute: number): DeployEvent => ({
  id: `dep-ev-${minute}`,
  kind: 'deploy',
  service: 'search',
  ts: T0 + minute * MINUTE,
  deployId: `dep-${minute}`,
  version: 'v1.0.0',
});

describe('detector rules', () => {
  it('returns nothing for an empty history', () => {
    expect(evaluate([], [])).toEqual([]);
  });

  it('needs two slow buckets in a row for a latency spike', () => {
    expect(evaluate([bucket(0, { latency: 900 })], [])).toEqual([]);
    const out = evaluate([bucket(0, { latency: 900 }), bucket(1, { latency: 1300 })], []);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'latency_spike', scope: 'open', peak: 1300 });
    expect(out[0]?.evidenceIds).toEqual(['lat-0', 'lat-1']);
  });

  it('does not fire at exactly the threshold', () => {
    const at = THRESHOLDS.latencyP95Ms;
    expect(evaluate([bucket(0, { latency: at }), bucket(1, { latency: at })], [])).toEqual([]);
  });

  it('treats a missing minute as a break in the run', () => {
    expect(evaluate([bucket(0, { errorRate: 0.3 }), bucket(2, { errorRate: 0.3 })], [])).toEqual(
      [],
    );
  });

  it('calls an error run with no recent deploy an error burst', () => {
    const out = evaluate([bucket(4, { errorRate: 0.2 }), bucket(5, { errorRate: 0.25 })], []);
    expect(out).toEqual([
      expect.objectContaining({ kind: 'error_burst', scope: 'open', peak: 0.25 }),
    ]);
  });

  it('blames a deploy inside the lookback window', () => {
    const out = evaluate(
      [bucket(20, { errorRate: 0.2 }), bucket(21, { errorRate: 0.2 })],
      [deploy(19)],
    );
    expect(out).toEqual([expect.objectContaining({ kind: 'bad_deploy', scope: 'dep-19' })]);
    expect(out[0]?.evidenceIds[0]).toBe('dep-ev-19');
  });

  it('ignores a deploy older than the lookback window', () => {
    const out = evaluate(
      [bucket(40, { errorRate: 0.2 }), bucket(41, { errorRate: 0.2 })],
      [deploy(2)],
    );
    expect(out[0]?.kind).toBe('error_burst');
  });

  it('picks the newest deploy when several are in range', () => {
    const out = evaluate(
      [bucket(20, { errorRate: 0.2 }), bucket(21, { errorRate: 0.2 })],
      [deploy(10), deploy(18)],
    );
    expect(out[0]?.scope).toBe('dep-18');
  });

  it('needs a rising queue above the limit for a backlog', () => {
    const rising = [
      bucket(0, { queueDepth: 150 }),
      bucket(1, { queueDepth: 190 }),
      bucket(2, { queueDepth: 240 }),
    ];
    expect(evaluate(rising, [])[0]).toMatchObject({ kind: 'queue_backlog', peak: 240 });
    const flat = [
      bucket(0, { queueDepth: 300 }),
      bucket(1, { queueDepth: 300 }),
      bucket(2, { queueDepth: 300 }),
    ];
    expect(evaluate(flat, [])).toEqual([]);
    const low = [
      bucket(0, { queueDepth: 50 }),
      bucket(1, { queueDepth: 100 }),
      bucket(2, { queueDepth: 150 }),
    ];
    expect(evaluate(low, [])).toEqual([]);
  });
});
