#!/usr/bin/env node
// Scans tracked and staged files (or the paths given) for secret-like strings and
// personal data that must never be committed. Exits 1 on any finding.
// Some patterns use a character class like [k] so this file does not match itself.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const PATTERNS = [
  ['cloud access key id', /\bA[K]IA[0-9A-Z]{16}\b/],
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['api key with sk prefix', /\bs[k]-[A-Za-z0-9_-]{20,}/],
  ['github token', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['google api key', /\bAI[z]a[0-9A-Za-z_-]{35}\b/],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  [
    'assigned secret',
    /\b(?:api[_-]?key|secret|token|passwd|password)\b\s*[:=]\s*['"][^'"\s]{12,}['"]/i,
  ],
  ['personal mailbox address', /[A-Za-z0-9._%+-]+@(?:gmail|yahoo|outlook|hotmail|icloud)\.com\b/i],
  ['phone number', /(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/],
];

const SKIP = [/^package-lock\.json$/, /^node_modules\//, /^dist\//, /^coverage\//];

function listFiles() {
  const args = process.argv.slice(2);
  if (args.length > 0) return args;
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
  });
  return out.split('\n').filter(Boolean);
}

let findings = 0;
for (const file of listFiles()) {
  if (SKIP.some((re) => re.test(file))) continue;
  let text;
  try {
    if (statSync(file).size > 2_000_000) continue;
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const [label, re] of PATTERNS) {
      if (re.test(line)) {
        findings++;
        console.log(`${file}:${i + 1}: possible ${label}`);
      }
    }
  });
  if (/(^|\/)\.env$/.test(file)) {
    findings++;
    console.log(`${file}: .env files must not be committed`);
  }
}

if (findings > 0) {
  console.log(`secret scan: ${findings} finding(s)`);
  process.exit(1);
}
console.log('secret scan: clean');
