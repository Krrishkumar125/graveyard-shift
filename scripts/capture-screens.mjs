// Starts the server on a spare port with an in-memory database, drives the UI
// in headless Chrome at laptop and phone widths, and saves screenshots.
// Usage: npm run build && node scripts/capture-screens.mjs [outDir]
// Callbacks passed to page.waitForFunction run inside the browser, where document exists.
/* global document */
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const outDir = resolve(process.argv[2] ?? 'docs/screenshots');
const port = Number(process.env.CAPTURE_PORT ?? 3417);
const chrome = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const base = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, ['dist/server/main.js'], {
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    DATABASE_PATH: ':memory:',
    LOG_LEVEL: 'warn',
    EXPLAINER: 'local',
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});

async function waitForHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}

async function capture(browser, name, viewport) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.goto(base, { waitUntil: 'networkidle0' });
  await page.screenshot({ path: `${outDir}/${name}-1-start.png` });

  // The demo night: bad deploy, messy network, flaky carrier.
  await page.click('button.demo');
  await page.waitForSelector('.timeline');
  for (let i = 0; i < 3; i++) {
    await page.click('xpath/.//button[text()="+5 min"]');
    await new Promise((r) => setTimeout(r, 300));
  }
  await page.waitForFunction(() =>
    document.querySelector('[data-testid=lcd-code]')?.textContent?.includes('*'),
  );
  await page.screenshot({ path: `${outDir}/${name}-2-paged.png`, fullPage: true });

  await page.click('.key-ack');
  await page.waitForFunction(() => document.querySelector('.pill')?.textContent === 'acknowledged');
  await page.screenshot({ path: `${outDir}/${name}-3-acknowledged.png`, fullPage: true });
  await page.close();
}

try {
  await mkdir(outDir, { recursive: true });
  await waitForHealth();
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: ['--no-sandbox', '--mute-audio'],
  });
  try {
    await capture(browser, 'laptop', { width: 1280, height: 800, deviceScaleFactor: 1 });
    await capture(browser, 'phone', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
  } finally {
    await browser.close();
  }
  console.log(`screenshots saved to ${outDir}`);
} finally {
  server.kill('SIGTERM');
}
