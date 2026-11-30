import { test, expect } from '@playwright/test';
import { startFakeS3 } from './vendor/fake-s3.mjs';
import { S3Client, signRequest, sha256Hex } from '../vendor/sync-s3-js/s3.js';

// Two browser profiles stand in for two devices, syncing through an S3 server.
//
// By default that is a stand-in started here, which checks request signatures
// the way a real one does. To use a real S3-compatible server instead, set
// S3_TEST_ENDPOINT, S3_TEST_ACCESS_KEY and S3_TEST_SECRET_KEY (and optionally
// S3_TEST_BUCKET and S3_TEST_REGION); the README shows how with SeaweedFS. It
// must accept cross-origin requests from the app.

const env = process.env;
const real = !!env.S3_TEST_ENDPOINT;
const bucket = env.S3_TEST_BUCKET || 'sync-test';
const region = env.S3_TEST_REGION || 'us-east-1';
const credentials = real
  ? { accessKeyId: env.S3_TEST_ACCESS_KEY, secretAccessKey: env.S3_TEST_SECRET_KEY }
  : { accessKeyId: 'test-access-key', secretAccessKey: 'test-secret-key' };
const run = Date.now().toString(36);

let fake = null;
let endpoint;
let admin; // for looking at what the devices stored

// Also waits for a real server to be ready, since it may have only just started.
async function createBucket() {
  const url = `${endpoint}/${bucket}`;
  const payloadHash = await sha256Hex(new Uint8Array());
  let problem;
  for (let attempt = 0; attempt < 30; attempt++) {
    const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
    const headers = { 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    const { authorization } = await signRequest({ ...credentials, region, method: 'PUT', url, payloadHash, amzDate, headers: { ...headers, host: new URL(url).host } });
    try {
      const res = await fetch(url, { method: 'PUT', headers: { ...headers, authorization } });
      if (res.ok || res.status === 409) return;
      problem = `${res.status} ${await res.text()}`;
    } catch (err) {
      problem = err.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Could not create bucket: ${problem}`);
}

// A server that has only just started can answer requests before it is able
// to store anything: a first write may fail, take many seconds, or (seen with
// SeaweedFS in another project) be accepted and then not read back as written.
// "Running", or answering HTTP, does not mean ready. The only test that does
// is whether it returns what it was just given, so ask that until it does,
// with a new object each time in case a failed one stays damaged.
async function waitUntilWritable() {
  let problem;
  for (let attempt = 0; attempt < 60; attempt++) {
    const key = `e2e-${run}-ready/probe-${attempt}-${Math.random().toString(36).slice(2)}`;
    const content = `ready ${key}`;
    try {
      await admin.put(key, new TextEncoder().encode(content));
      const back = await admin.get(key);
      if (back && new TextDecoder().decode(back) === content) {
        await admin.delete(key);
        return;
      }
      problem = 'what was written did not read back the same';
    } catch (err) {
      problem = err.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`The S3 server never became ready: ${problem}`);
}

test.beforeAll(async ({}, testInfo) => {
  if (real) {
    testInfo.setTimeout(120_000);
    endpoint = env.S3_TEST_ENDPOINT;
    await createBucket();
    admin = new S3Client({ endpoint, region, bucket, ...credentials });
    await waitUntilWritable();
  } else {
    fake = await startFakeS3({ credentials, sign: signRequest });
    endpoint = fake.url;
  }
  admin = new S3Client({ endpoint, region, bucket, ...credentials });
});
test.afterAll(async () => {
  if (real) for (const key of (await admin.list({ prefix: `e2e-${run}-` })).keys) await admin.delete(key);
  await fake?.close();
});

// Each test works in its own folder of the bucket.
const folderFor = (testInfo, name) => `e2e-${run}-${testInfo.workerIndex}-${name}`;
const stored = async (folder) => (await admin.list({ prefix: `${folder}/` })).keys;

const row = (page, title) => page.locator('#tasks li.task', { has: page.getByText(title, { exact: true }) });

async function newDevice(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.errors = errors;
  await page.goto('/#/v/inbox');
  await page.waitForSelector('html.ready');
  return page;
}

async function addTask(page, title) {
  await page.fill('#new-task', title);
  await page.press('#new-task', 'Enter');
  await expect(row(page, title)).toBeVisible();
}

async function setUpSync(page, folder, overrides = {}) {
  await page.click('#btn-settings');
  await page.click('#btn-sync-setup');
  const values = { endpoint, region, bucket, prefix: folder, ...credentials, ...overrides };
  for (const [name, value] of Object.entries(values)) await page.fill(`#sync-setup [name="${name}"]`, value);
  await page.click('#sync-setup [type="submit"]');
}

async function syncNow(page) {
  await page.evaluate(() => window.__todo.sync.syncNow());
}

// A first sync uploads everything and can take a while on a slow machine.
const expectSynced = (page) => expect(page.locator('#sync-status')).toContainText('Synced', { timeout: 20_000 });

const closeDialog = (page) => page.click('.dialog-close button');

test('two devices sync through encrypted storage', async ({ browser }, testInfo) => {
  const folder = folderFor(testInfo, 'two');
  const laptop = await newDevice(browser);
  const phone = await newDevice(browser);

  // The laptop has tasks from before sync was set up.
  await addTask(laptop, 'Renew passport');
  await addTask(laptop, 'Book flights');
  await setUpSync(laptop, folder);
  await expectSynced(laptop);
  await expect(laptop.locator('#sync-where')).toContainText(`bucket ${bucket}, folder ${folder}`);

  // Get the setup code and join from the phone.
  await laptop.click('#btn-sync-code');
  const code = await laptop.locator('#sync-code').inputValue();
  expect(code).toMatch(/^todo-alternative-sync-1\./);
  await closeDialog(laptop);

  await addTask(phone, 'Already on the phone');
  await phone.click('#btn-settings');
  await phone.click('#btn-sync-join');
  await phone.fill('#sync-join [name="code"]', 'not a code');
  await phone.click('#sync-join [type="submit"]');
  await expect(phone.locator('#sync-join .error')).toHaveText('That is not a setup code');
  await phone.fill('#sync-join [name="code"]', code);
  await phone.click('#sync-join [type="submit"]');
  await expectSynced(phone);
  await closeDialog(phone);
  await expect(row(phone, 'Renew passport')).toBeVisible();
  await expect(row(phone, 'Book flights')).toBeVisible();

  // Changes flow both ways. Edits are sent by themselves shortly after they
  // are made; the other side picks them up on its next check.
  await row(phone, 'Book flights').getByRole('checkbox').click();
  await addTask(phone, 'Buy travel adapter');
  await expect.poll(async () => (await stored(folder)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
  await syncNow(laptop);
  await expect(row(laptop, 'Buy travel adapter')).toBeVisible();
  await expect(row(laptop, 'Already on the phone')).toBeVisible();
  await expect(row(laptop, 'Book flights')).toHaveClass(/completed/);

  // Still syncing after a restart.
  await laptop.reload();
  await laptop.waitForSelector('html.ready');
  await addTask(laptop, 'Added after restart');
  await syncNow(laptop);
  await syncNow(phone);
  await expect(row(phone, 'Added after restart')).toBeVisible();

  // What the storage holds is unreadable.
  const keys = await stored(folder);
  expect(keys.length).toBeGreaterThan(2);
  for (const key of keys) {
    expect(key.slice(folder.length)).toMatch(/^\/[0-9a-f]{32}\/[0-9a-f-]{36}\/\d{10}$/);
    const text = Buffer.from(await admin.get(key)).toString('latin1');
    for (const word of ['passport', 'flights', 'adapter', 'title']) expect(text).not.toContain(word);
  }
  expect(laptop.errors).toEqual([]);
  expect(phone.errors).toEqual([]);
});

test('problems setting up are explained, and nothing is kept', async ({ browser }, testInfo) => {
  const page = await newDevice(browser);
  await setUpSync(page, folderFor(testInfo, 'bad'), { secretAccessKey: 'wrong' });
  await expect(page.locator('#sync-setup .error')).toContainText('refused the access key or secret key');
  await page.fill('#sync-setup [name="endpoint"]', 'http://localhost:1');
  await page.click('#sync-setup [type="submit"]');
  await expect(page.locator('#sync-setup .error')).toContainText('Could not reach the storage');
  await page.reload();
  await page.waitForSelector('html.ready');
  expect(await page.evaluate(() => window.__todo.sync.enabled)).toBe(false);
});

test('sync can be stopped, and trouble later is flagged', async ({ browser }, testInfo) => {
  const folder = folderFor(testInfo, 'stop');
  const page = await newDevice(browser);
  await addTask(page, 'Stays here');
  await setUpSync(page, folder);
  await expectSynced(page);
  await closeDialog(page);

  // The storage becomes unreachable.
  await page.route(`${endpoint}/**`, (route) => route.abort());
  await syncNow(page);
  await expect(page.locator('#btn-settings')).toHaveClass(/attention/);
  await page.click('#btn-settings');
  await expect(page.locator('#sync-status')).toContainText('Could not sync');
  await page.unroute(`${endpoint}/**`);
  await page.click('#btn-sync-now');
  await expectSynced(page);
  await expect(page.locator('#btn-settings')).not.toHaveClass(/attention/);

  page.once('dialog', (d) => d.accept());
  await page.click('#btn-sync-stop');
  await expect(page.locator('#btn-sync-setup')).toBeVisible();
  await closeDialog(page);
  const before = (await stored(folder)).length;
  expect(before).toBe(1);
  await addTask(page, 'Not sent anywhere');
  await page.reload();
  await page.waitForSelector('html.ready');
  await expect(row(page, 'Stays here')).toBeVisible();
  expect(await page.evaluate(() => window.__todo.sync.enabled)).toBe(false);
  expect((await stored(folder)).length).toBe(before);
});

test('a second tab picks up sync being set up, and only one tab syncs at a time', async ({ browser }, testInfo) => {
  const folder = folderFor(testInfo, 'tabs');
  const first = await newDevice(browser);
  const second = await first.context().newPage();
  await second.goto('/#/v/inbox');
  await second.waitForSelector('html.ready');
  await setUpSync(first, folder);
  await expectSynced(first);
  await expect.poll(() => second.evaluate(() => window.__todo.sync.enabled)).toBe(true);

  await addTask(second, 'From the second tab');
  await Promise.all([syncNow(first), syncNow(second)]);
  await expect.poll(async () => (await stored(folder)).length).toBe(1);
});
