// Takes the screenshots in screenshots/, for the README and the web site.
//
//   npm run screenshots
//
// Needs what the browser tests need (npm install, and Chromium: see the
// README). The page is the real one, in a fresh browser profile, with the
// made-up tasks of store-js (demo/) brought in through Import backup. Those
// tasks are for one particular day, so the page's clock is set to the moment
// the file says it was exported, and its time zone to UTC.
//
// The app uses whatever font the system has for its user interface, which
// would make the pictures differ from one machine to the next. Here it is
// given one font, Inter, which is used for nothing else.

import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'screenshots');
const demo = join(root, 'e2e/vendor/demo-backup.json');
const font = join(root, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');
const port = 8125;
const origin = `http://localhost:${port}/`;

const nav = (page, name) => page.locator('.sidebar .nav-item', { has: page.getByText(name, { exact: true }) });
async function show(page, view) {
  await nav(page, view).click();
  await expect(nav(page, view)).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#detail')).toBeHidden();
}
async function openTask(page, title) {
  await page.locator('#tasks .task-body', { hasText: title }).click();
  await expect(page.locator('#d-title')).toHaveValue(title);
}

// File name: what to show, and in which colours.
const SHOTS = {
  'my-day': { go: (page) => show(page, 'My Day') },
  'my-day-dark': { dark: true, go: (page) => show(page, 'My Day') },
  task: { go: async (page) => { await show(page, 'My Day'); await openTask(page, 'Write the quarterly report'); } },
  planned: { go: (page) => show(page, 'Planned') },
  list: { go: (page) => show(page, 'Home') },
};

async function startServer() {
  const server = spawn(process.execPath, [join(root, 'tools/serve.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HOST: '127.0.0.1' } });
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve); // it says when it is listening
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`The server stopped (${code}). Is port ${port} in use?`)));
  });
  return server;
}

const now = new Date(JSON.parse(await readFile(demo, 'utf8')).exportedAt);
const fontCss = `
  @font-face { font-family: Screenshot; font-weight: 100 900; src: url(data:font/woff2;base64,${(await readFile(font)).toString('base64')}); }
  :root, body { font-family: Screenshot, sans-serif !important; }`;

await mkdir(out, { recursive: true });
const server = await startServer();
let browser;
try {
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(now);
  await page.goto(origin);
  await page.waitForSelector('html.ready');
  await page.setInputFiles('#import-file', demo);
  await expect(page.locator('#import-result')).toContainText('Imported', { useInnerText: false });
  await page.addStyleTag({ content: fontCss });
  await page.evaluate(() => document.fonts.load('16px Screenshot'));

  for (const [name, { dark = false, go }] of Object.entries(SHOTS)) {
    await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
    await go(page);
    // Nothing focused, or under the pointer.
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(out, `${name}.png`), animations: 'disabled' });
    console.log(`screenshots/${name}.png`);
  }
  if (errors.length) throw new Error(`Errors in the page:\n${errors.join('\n')}`);
} finally {
  await browser?.close();
  server.kill();
}
