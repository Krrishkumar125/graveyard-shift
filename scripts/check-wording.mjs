#!/usr/bin/env node
// House style for public text: no em dashes or en dashes in tracked text files
// or in commit messages. Run with --commits to also check git history.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const DASHES = /[\u2013\u2014]/;
const TEXT = /\.(md|ts|tsx|js|mjs|json|ya?ml|txt|html|css)$/;
let bad = 0;

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((f) => f && TEXT.test(f) && f !== 'package-lock.json');

for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, i) => {
    if (DASHES.test(line)) {
      bad++;
      console.log(`${file}:${i + 1}: em or en dash`);
    }
  });
}

if (process.argv.includes('--commits')) {
  let log = '';
  try {
    log = execFileSync('git', ['log', '--format=%H%x00%B%x01'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    log = '';
  }
  for (const entry of log.split('\x01')) {
    const [sha, body] = entry.trim().split('\x00');
    if (sha && body && DASHES.test(body)) {
      bad++;
      console.log(`commit ${sha.slice(0, 7)}: em or en dash in message`);
    }
  }
}

if (bad > 0) {
  console.log(`wording check: ${bad} problem(s)`);
  process.exit(1);
}
console.log('wording check: ok');
