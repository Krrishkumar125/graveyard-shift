import { describe, expect, it } from 'vitest';
import { DetectionPipeline } from '../../src/detectors/pipeline.js';
import { generate } from '../../src/generator/generate.js';
import { MINUTE } from '../../src/util/clock.js';
import { T0 } from '../helpers/fixtures.js';

const metric = (id: string, minute: number, value: number) => ({
  id,
  kind: 'metric' as const,
  service: 'checkout' as const,
  ts: T0 + minute * MINUTE + 1000,
  name: 'error_rate' as const,
  value,
});

describe('detection pipeline', () => {
  it('rejects events that fail the schema', () => {
    const p = new DetectionPipeline();
    expect(p.ingest({ id: 'x', kind: 'metric' })).toBe('invalid');
    expect(p.ingest({ ...metric('m', 0, 0.1), service: 'mainframe' })).toBe('invalid');
    expect(p.stats.invalid).toBe(2);
  });

  it('drops an event id it has already seen', () => {
    const p = new DetectionPipeline();
    expect(p.ingest(metric('a', 0, 0.1))).toBe('accepted');
    expect(p.ingest(metric('a', 0, 0.1))).toBe('duplicate');
    expect(p.stats).toMatchObject({ accepted: 1, duplicates: 1 });
  });

  it('waits for the lateness window before judging a bucket', () => {
    const p = new DetectionPipeline({ latenessMs: 2 * MINUTE });
    p.ingest(metric('a', 0, 0.3));
    p.ingest(metric('b', 1, 0.3));
    expect(p.close(T0 + 3 * MINUTE - 1)).toEqual([]);
    expect(p.stats.bucketsClosed).toBe(0);
    expect(p.close(T0 + 4 * MINUTE)).toEqual([expect.objectContaining({ kind: 'error_burst' })]);
  });

  it('counts events for an already judged bucket as late and ignores them', () => {
    const p = new DetectionPipeline({ latenessMs: 0 });
    p.ingest(metric('a', 0, 0.01));
    p.close(T0 + 5 * MINUTE);
    expect(p.ingest(metric('b', 1, 0.9))).toBe('late');
    expect(p.stats.late).toBe(1);
  });

  it('accepts events that arrive out of order before their bucket closes', () => {
    const p = new DetectionPipeline({ latenessMs: 2 * MINUTE });
    expect(p.ingest(metric('b', 1, 0.3))).toBe('accepted');
    expect(p.ingest(metric('a', 0, 0.3))).toBe('accepted');
    expect(p.close(T0 + 10 * MINUTE).map((d) => d.kind)).toContain('error_burst');
  });

  it('gives the same detections for a shuffled batch as for the ordered stream', () => {
    const events = generate({ scenario: 'error_burst', seed: 4 });
    const ordered = new DetectionPipeline();
    for (const e of events) ordered.ingest(e);
    const reversed = new DetectionPipeline();
    for (const e of [...events].reverse()) reversed.ingest(e);
    const end = T0 + 60 * MINUTE;
    expect(reversed.close(end)).toEqual(ordered.close(end));
  });
});
