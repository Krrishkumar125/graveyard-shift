import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/server/app.js';

let dir: string;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'graveyard-web-'));
  mkdirSync(join(dir, 'public'));
  writeFileSync(join(dir, 'secret.txt'), 'outside the web root');
  writeFileSync(join(dir, 'public', 'index.html'), '<h1>shift</h1>');
  writeFileSync(join(dir, 'public', 'app.js'), 'console.log(1);');
  app = buildApp({ logLevel: 'silent', version: 'test', webRoot: join(dir, 'public') });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('static web app', () => {
  it('serves the index page and assets', async () => {
    const index = await app.inject({ method: 'GET', url: '/' });
    expect(index.statusCode).toBe(200);
    expect(index.headers['content-type']).toContain('text/html');
    expect(index.body).toContain('<h1>shift</h1>');

    const asset = await app.inject({ method: 'GET', url: '/app.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toBe('console.log(1);');
  });

  it('does not serve files outside the web root', async () => {
    for (const url of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBeGreaterThanOrEqual(400);
      expect(res.body, url).not.toContain('outside the web root');
    }
  });
});
