#!/usr/bin/env node
// Fails if the .kiro folder is missing pieces, is ignored by git, or is not tracked.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const required = [
  '.kiro/specs/graveyard-shift/requirements.md',
  '.kiro/specs/graveyard-shift/design.md',
  '.kiro/specs/graveyard-shift/tasks.md',
];
const problems = [];

for (const file of required) {
  if (!existsSync(file)) problems.push(`missing ${file}`);
}

const tracked = execFileSync('git', ['ls-files', '--cached', '.kiro'], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);
for (const dir of ['.kiro/specs/', '.kiro/steering/', '.kiro/hooks/']) {
  if (!tracked.some((f) => f.startsWith(dir))) problems.push(`nothing tracked under ${dir}`);
}
for (const file of [
  ...required,
  '.kiro/steering/product.md',
  '.kiro/hooks/run-tests-on-save.json',
]) {
  const ignored = spawnSync('git', ['check-ignore', '-q', file]).status === 0;
  if (ignored) problems.push(`${file} is ignored by .gitignore`);
}

if (problems.length > 0) {
  for (const p of problems) console.log(`kiro check: ${p}`);
  process.exit(1);
}
console.log(`kiro check: ok (${tracked.length} tracked files under .kiro)`);
