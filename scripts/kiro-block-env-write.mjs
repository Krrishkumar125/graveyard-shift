#!/usr/bin/env node
// Kiro PreToolUse hook. Reads the hook context from stdin and blocks (exit 2)
// any tool call that targets a real .env file. .env.example stays editable.
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
});
process.stdin.on('end', () => {
  const targetsEnv = /(^|[\\/"'\s])\.env(\.(?!example\b)[\w-]+)?(["'\s]|$)/m.test(input);
  if (targetsEnv) {
    console.error(
      'Blocked: .env files hold real values and are never written by tools. Edit .env.example instead.',
    );
    process.exit(2);
  }
  process.exit(0);
});
