import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { EVAL_CASES } from '../eval/cases.js';
import { renderReport } from '../eval/report.js';
import { runEval } from '../eval/score.js';

const { values } = parseArgs({
  options: {
    out: { type: 'string', default: 'docs/eval-report.md' },
    'no-write': { type: 'boolean', default: false },
  },
});

const { results, summary } = await runEval(EVAL_CASES);
const report = renderReport(summary, results, 'local (deterministic, no model calls)');
if (!values['no-write']) {
  mkdirSync(dirname(values.out), { recursive: true });
  writeFileSync(values.out, report);
  console.log(`wrote ${values.out}`);
}
console.log(
  `eval ${summary.passed ? 'PASS' : 'FAIL'}: ${summary.cases} scenarios, detection ${Math.round(summary.detectionAccuracy * 100)}%, explanation ${Math.round(summary.explanationAccuracy * 100)}%, false pages ${summary.falsePages}, duplicate pages ${summary.duplicatePages}, p95 time to page ${summary.p95TimeToPageMin?.toFixed(2) ?? 'n/a'} min`,
);
if (!summary.passed) process.exit(1);
