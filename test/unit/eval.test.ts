import { describe, expect, it } from 'vitest';
import { EVAL_CASES } from '../../src/eval/cases.js';
import { msBucket, renderReport } from '../../src/eval/report.js';
import { percentile, runEval } from '../../src/eval/score.js';
import { GroundedExplainer } from '../../src/explainer/grounded.js';

describe('eval harness', () => {
  it('has at least 20 uniquely named scenarios, including quiet nights and thin evidence', () => {
    expect(EVAL_CASES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(EVAL_CASES.map((c) => c.id)).size).toBe(EVAL_CASES.length);
    expect(EVAL_CASES.some((c) => c.truth === null)).toBe(true);
    expect(EVAL_CASES.some((c) => c.expectedExplanation === 'unknown')).toBe(true);
  });

  it('passes with zero duplicate and false pages and no misses', async () => {
    const { results, summary } = await runEval(
      EVAL_CASES,
      new GroundedExplainer({ timer: () => 0 }),
    );
    expect(summary).toMatchObject({
      passed: true,
      duplicatePages: 0,
      falsePages: 0,
      unexpectedDeadLetters: 0,
    });
    expect(summary.explanationAccuracy).toBeGreaterThanOrEqual(0.9);
    expect(results.filter((r) => r.explanationCorrect === false).map((r) => r.id)).toEqual([]);
    expect(results.filter((r) => !r.detectionCorrect).map((r) => r.id)).toEqual([]);
    const report = renderReport(summary, results, 'local');
    expect(report).toContain('| Duplicate pages | 0 |');
    expect(report).not.toMatch(/[\u2013\u2014]/);
  });

  it('computes nearest rank percentiles', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });

  it('buckets wall clock times so the report stays stable', () => {
    expect(msBucket(0.3)).toBe('under 1 ms');
    expect(msBucket(7)).toBe('under 10 ms');
    expect(msBucket(2500.2)).toBe('2501 ms');
    expect(msBucket(null)).toBe('n/a');
  });
});
