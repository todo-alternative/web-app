import { test, expect } from '@playwright/test';
import { startFakeS3 } from './vendor/fake-s3.mjs';
import { S3Client, signRequest, sha256Hex } from '../vendor/sync-s3-js/s3.js';
import { decodeRecoveryKit } from '../vendor/sync-s3-js/config.js';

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

// Fills in the form and starts. If it works the recovery kit is shown, which
// has to be acknowledged; resolves to the kit.
async function setUpSync(page, folder, overrides = {}, { works = true } = {}) {
  await page.click('#btn-settings');
  await page.click('#btn-sync-setup');
  const values = { endpoint, region, bucket, prefix: folder, ...credentials, name: 'Laptop', ...overrides };
  for (const [name, value] of Object.entries(values)) await page.fill(`#sync-setup [name="${name}"]`, value);
  await page.click('#sync-setup [type="submit"]');
  if (!works) return null;
  await expect(page.locator('#sync-kit')).toBeVisible({ timeout: 20_000 });
  const kit = await page.locator('#sync-kit-text').inputValue();
  expect(kit).toMatch(/^todo-alternative-recovery-2\./);
  await expect(page.locator('#btn-kit-done')).toBeDisabled();
  await page.check('#sync-kit-saved');
  await page.click('#btn-kit-done');
  return kit;
}

async function setupCode(page) {
  await page.click('#btn-sync-code');
  await expect(page.locator('#sync-code-box')).toBeVisible();
  const code = await page.locator('#sync-code').inputValue();
  // The same code as a picture, for a phone's camera.
  await expect(page.locator('#sync-qr svg')).toBeVisible();
  expect(await page.evaluate(async (text) => {
    const made = document.createElement('div');
    made.innerHTML = (await import('./js/qr.js')).qrSvg(text);
    return made.innerHTML === document.querySelector('#sync-qr').innerHTML;
  }, code)).toBe(true);
  const box = await page.locator('#sync-qr').boundingBox();
  expect(Math.abs(box.width - box.height)).toBeLessThan(2);
  expect(box.width).toBeGreaterThan(300);
  expect(code).toMatch(/^todo-alternative-sync-3\./);
  // Neither is left in the page once out of sight.
  await page.click('#btn-sync-code');
  await expect(page.locator('#sync-code-box')).toBeHidden();
  expect(await page.locator('#sync-code').inputValue()).toBe('');
  await expect(page.locator('#sync-qr svg')).toHaveCount(0);
  return code;
}

// With the dialog open, on a device that is not syncing or has been removed.
async function join(page, code, name) {
  await page.locator('#btn-sync-join:visible, #btn-out-join:visible, #btn-sync-rejoin:visible').click();
  await page.fill('#sync-join [name="code"]', code);
  await page.fill('#sync-join [name="name"]', name);
  await page.click('#sync-join [type="submit"]');
  await expectSynced(page);
}

// The objects holding tasks, as against the records of which devices belong.
const VAULT_OBJECT = /^\/[0-9a-f]{32}\/[0-9a-f-]{36}\/\d{10}$/;
const taskObjects = async (folder) => (await stored(folder)).filter((k) => VAULT_OBJECT.test(k.slice(folder.length)));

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

  await expect(laptop.locator('#sync-where')).toContainText('This device is “Laptop”');

  // Get the setup code and join from the phone.
  const code = await setupCode(laptop);
  await closeDialog(laptop);

  await addTask(phone, 'Already on the phone');
  await phone.click('#btn-settings');
  await phone.click('#btn-sync-join');
  await phone.fill('#sync-join [name="code"]', 'not a code');
  await phone.click('#sync-join [type="submit"]');
  await expect(phone.locator('#sync-join .error')).toHaveText('That is not a setup code');
  await expect(phone.locator('#sync-join [name="name"]')).toHaveValue(/^Chrome on /);
  await phone.fill('#sync-join [name="code"]', code);
  await phone.fill('#sync-join [name="name"]', 'Phone');
  await phone.click('#sync-join [type="submit"]');
  await expectSynced(phone);
  await closeDialog(phone);
  await expect(row(phone, 'Renew passport')).toBeVisible();
  await expect(row(phone, 'Book flights')).toBeVisible();

  // Changes flow both ways. Edits are sent by themselves shortly after they
  // are made; the other side picks them up on its next check.
  await row(phone, 'Book flights').getByRole('checkbox').click();
  await addTask(phone, 'Buy travel adapter');
  await expect.poll(async () => (await taskObjects(folder)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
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
  expect((await taskObjects(folder)).length).toBeGreaterThan(2);
  for (const key of keys) {
    const name = key.slice(folder.length);
    if (!VAULT_OBJECT.test(name)) expect(name).toMatch(/^\/[0-9a-f]{32}\/(epochs\/\d{10}-[0-9a-f]{16}|devices\/\d{10}-[0-9a-f]{16}\/[0-9a-f-]{36})$/);
    const text = Buffer.from(await admin.get(key)).toString('latin1');
    for (const word of ['passport', 'flights', 'adapter', 'title', 'Laptop', 'Phone']) expect(text).not.toContain(word);
  }
  expect(laptop.errors).toEqual([]);
  expect(phone.errors).toEqual([]);
});

test('the set-up form links to the help with storage', async ({ browser }) => {
  const page = await newDevice(browser);
  await page.click('#btn-settings');
  const link = page.getByRole('link', { name: 'How to set one up' });
  await expect(link).toBeHidden();
  await page.click('#btn-sync-setup');
  await expect(link).toBeVisible();
  // The site itself is not asked: what matters is where the link leads, and
  // that the app stays open.
  await page.context().route('https://todo-alternative.com/**', (route) => route.fulfill({ contentType: 'text/html', body: 'help' }));
  const [help] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  await help.waitForURL('https://todo-alternative.com/storage-setup.html');
  await expect(page.locator('#sync-setup')).toBeVisible();
});

test('problems setting up are explained, and nothing is kept', async ({ browser }, testInfo) => {
  const page = await newDevice(browser);
  await setUpSync(page, folderFor(testInfo, 'bad'), { secretAccessKey: 'wrong' }, { works: false });
  await expect(page.locator('#sync-setup .error')).toContainText('refused the access key or secret key');
  await page.fill('#sync-setup [name="endpoint"]', 'http://localhost:1');
  await page.click('#sync-setup [type="submit"]');
  await expect(page.locator('#sync-setup .error')).toContainText('Could not reach the storage');
  await page.reload();
  await page.waitForSelector('html.ready');
  expect(await page.evaluate(() => window.__todo.sync.enabled)).toBe(false);
  expect(await page.evaluate(() => window.__todo.store.replica.getMeta('sync.device'))).toBeFalsy();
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
  expect((await taskObjects(folder)).length).toBe(1);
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
  await expect.poll(async () => (await taskObjects(folder)).length).toBe(1);
});

test('a lost device is removed with the recovery kit, then shut out of the storage', async ({ browser }) => {
  // A server of its own, so that its access keys can be changed.
  const OLD = { accessKeyId: 'old-access-key', secretAccessKey: 'old-secret-key' };
  const NEW = { accessKeyId: 'new-access-key', secretAccessKey: 'new-secret-key' };
  const server = await startFakeS3({ credentials: [OLD], sign: signRequest });
  try {
    const [laptop, phone, tablet] = [await newDevice(browser), await newDevice(browser), await newDevice(browser)];
    await addTask(laptop, 'From before');
    const kit = await setUpSync(laptop, 'lost', { endpoint: server.url, ...OLD });
    await expectSynced(laptop);
    for (const [page, name] of [[phone, 'Phone'], [tablet, 'Tablet']]) {
      const code = await setupCode(laptop);
      await page.click('#btn-settings');
      await join(page, code, name);
      await closeDialog(page);
    }
    await expect(row(tablet, 'From before')).toBeVisible();

    // The tablet is lost. The laptop's list shows all three.
    await laptop.click('#btn-sync-devices');
    await expect(laptop.locator('#sync-device-list li')).toHaveText([/^Laptop \(this device, added /, /^Phone \(added .* by this device\)$/, /^Tablet \(added .* by this device\)$/]);
    await laptop.click('#btn-devices-remove');
    await laptop.fill('#sync-ask [name="kit"]', 'something else');
    await laptop.click('#sync-ask [type="submit"]');
    await expect(laptop.locator('#sync-ask .error')).toHaveText('That is not a recovery kit');
    await laptop.fill('#sync-ask [name="kit"]', kit);
    await laptop.click('#sync-ask [type="submit"]');
    await expect(laptop.locator('#sync-keep-list input:disabled')).toHaveCount(1);
    await laptop.locator('#sync-keep-list li', { hasText: 'Tablet' }).getByRole('checkbox').uncheck();
    let asked = '';
    laptop.once('dialog', (d) => { asked = d.message(); d.accept(); });
    await laptop.click('#btn-keep-go');
    await expect(laptop.locator('#sync-done-what')).toHaveText('Removed: Tablet.');
    expect(asked).toContain('Remove Tablet?');

    // The tablet finds out, and gets nothing more.
    await syncNow(phone);
    await syncNow(tablet);
    await expect(tablet.locator('#btn-settings')).toHaveClass(/attention/);
    await tablet.click('#btn-settings');
    await expect(tablet.locator('#sync-out-why')).toContainText('This device has been removed from sync');
    await closeDialog(tablet);

    // A new access key for the storage, which the phone picks up.
    server.accepted.push(NEW);
    await laptop.click('#btn-done-key');
    await laptop.fill('#sync-key [name="accessKeyId"]', NEW.accessKeyId);
    await laptop.fill('#sync-key [name="secretAccessKey"]', 'mistyped');
    await laptop.click('#sync-key [type="submit"]');
    await expect(laptop.locator('#sync-key .error')).toContainText('refused the access key or secret key');
    await laptop.fill('#sync-key [name="secretAccessKey"]', NEW.secretAccessKey);
    await laptop.click('#sync-key [type="submit"]');
    await expect(laptop.locator('#sync-key-done')).toBeVisible();

    // A recovery kit with the new key, in exchange for the old one.
    await laptop.click('#btn-kit-update');
    await laptop.fill('#sync-ask [name="kit"]', kit);
    await laptop.click('#sync-ask [type="submit"]');
    await expect(laptop.locator('#sync-kit')).toBeVisible();
    const newKit = await laptop.locator('#sync-kit-text').inputValue();
    expect(decodeRecoveryKit(newKit).storage.accessKeyId).toBe(NEW.accessKeyId);
    expect(decodeRecoveryKit(newKit).recovery).toEqual(decodeRecoveryKit(kit).recovery);
    await laptop.check('#sync-kit-saved');
    await laptop.click('#btn-kit-done');
    await expect(laptop.locator('#sync-old-key')).toContainText('The old storage key still works');

    await syncNow(phone);
    server.accepted.splice(0, 1); // the old key is deleted at the provider
    await syncNow(laptop);
    await expect(laptop.locator('#sync-old-key')).toBeEmpty();
    await closeDialog(laptop);
    await addTask(laptop, 'After the tablet went');
    await syncNow(laptop);
    await syncNow(phone);
    await expect(row(phone, 'After the tablet went')).toBeVisible();
    await syncNow(tablet);
    await expect(row(tablet, 'After the tablet went')).toHaveCount(0);

    // Found again, the tablet is added like a new device.
    await phone.click('#btn-settings');
    const code = await setupCode(phone);
    await tablet.click('#btn-settings');
    await join(tablet, code, 'Tablet');
    await closeDialog(tablet);
    await expect(row(tablet, 'After the tablet went')).toBeVisible();
    for (const page of [laptop, phone, tablet]) expect(page.errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test('the recovery kit gets a new device in when every other is gone', async ({ browser }, testInfo) => {
  const folder = folderFor(testInfo, 'recover');
  const laptop = await newDevice(browser);
  await addTask(laptop, 'Only on the laptop and in the storage');
  const kit = await setUpSync(laptop, folder);
  await expectSynced(laptop);
  await closeDialog(laptop);

  const replacement = await newDevice(browser);
  await replacement.click('#btn-settings');
  await replacement.click('#btn-sync-recover');
  await replacement.fill('#sync-recover [name="kit"]', kit.slice(0, -40));
  await replacement.click('#sync-recover [type="submit"]');
  await expect(replacement.locator('#sync-recover .error')).toHaveText('The code is incomplete or damaged');
  await replacement.fill('#sync-recover [name="kit"]', kit);
  await replacement.fill('#sync-recover [name="name"]', 'Replacement');
  await replacement.click('#sync-recover [type="submit"]');
  await expect(replacement.locator('#sync-keep-list li')).toHaveText([/^Laptop/]);
  await replacement.locator('#sync-keep-list').getByRole('checkbox').uncheck();
  replacement.once('dialog', (d) => d.accept());
  await replacement.click('#btn-keep-go');
  await expect(replacement.locator('#sync-done-what')).toHaveText('Removed: Laptop.');
  await replacement.click('#sync-done [data-back]');
  await expectSynced(replacement);
  await expect(replacement.locator('#sync-where')).toContainText('This device is “Replacement”');
  await closeDialog(replacement);
  await expect(row(replacement, 'Only on the laptop and in the storage')).toBeVisible();

  await syncNow(laptop);
  await laptop.click('#btn-settings');
  await expect(laptop.locator('#sync-out')).toBeVisible();
  expect(replacement.errors).toEqual([]);
  expect(laptop.errors).toEqual([]);
});

test('sync set up before devices had keys of their own has to be set up again', async ({ browser }) => {
  const page = await newDevice(browser);
  await page.evaluate(() => window.__todo.store.replica.setMeta('sync.config', { endpoint: 'https://s3.example.com', bucket: 'b', secret: 'x' }));
  await page.reload();
  await page.waitForSelector('html.ready');
  await expect(page.locator('#btn-settings')).toHaveClass(/attention/);
  await page.click('#btn-settings');
  await expect(page.locator('#sync-notice')).toContainText('has to be set up again');
  expect(await page.evaluate(() => window.__todo.sync.enabled)).toBe(false);
});

test('the sync scope shows what sync has on record, what is in the storage, and what it asked for', async ({ browser }, testInfo) => {
  const folder = folderFor(testInfo, 'scope');
  const laptop = await newDevice(browser);
  const phone = await newDevice(browser);
  await addTask(laptop, 'Water the plants');
  await setUpSync(laptop, folder);
  await expectSynced(laptop);
  const code = await setupCode(laptop);
  await phone.click('#btn-settings');
  await join(phone, code, 'Phone');
  await closeDialog(phone);
  await addTask(phone, 'Feed the cat');
  await syncNow(phone);
  await syncNow(laptop);
  await expect(row(laptop, 'Feed the cat')).toBeVisible();

  // Out of the way until asked for.
  await expect(laptop.locator('#scope')).toBeHidden();
  await laptop.click('#btn-sync-scope');
  const scope = laptop.locator('#scope');
  await expect(scope).toBeVisible();
  await expect(scope.locator('#scope-status')).toContainText('Synced');
  const fact = (label) => scope.locator('#scope-facts dt', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');
  await expect(fact('This device')).toContainText('“Laptop”');
  await expect(fact('Storage')).toHaveText(`${endpoint}/${bucket}/${folder}/`);
  await expect(fact('Waiting to be sent')).toHaveText('Nothing');
  await expect(fact('Has everything in the storage')).toHaveText('Yes, as of the last round.');
  await expect(fact('Merged from other devices')).toContainText('up to its object');
  await expect(fact('Next compaction')).toContainText('of 200 gone by');

  // The storage is asked nothing until the button is pressed.
  await expect(scope.locator('#scope-storage table')).toHaveCount(0);
  await scope.locator('#btn-scope-look').click();
  const devices = scope.locator('#scope-storage tbody tr');
  await expect(devices).toHaveCount(2);
  await expect(devices.nth(0)).toContainText('Laptop');
  await expect(devices.nth(0)).toContainText('This device');
  await expect(devices.nth(1)).toContainText('Phone');
  await expect(devices.nth(1)).toContainText('All of it');
  const tasks = await taskObjects(folder);
  await expect(scope.locator('#scope-storage')).toContainText(`Tasks: ${tasks.length} objects, `);
  await expect(scope.locator('#scope-storage')).toContainText('Records of which devices belong: 2 objects, ');
  await expect(fact('Merged from other devices')).toContainText('Phone (');

  // Activity: the look just made, and before it the rounds, each with its requests.
  const groups = scope.locator('#scope-log > li');
  await expect(groups.first().locator('summary')).toContainText('Outside a round:');
  await expect(scope.locator('#scope-log summary', { hasText: /Round \(asked for\): 1 change received/ })).toHaveCount(1);
  await expect(scope.locator('#scope-log summary', { hasText: /Round \(setting up\): 1 change sent/ })).toHaveCount(1);
  const received = scope.locator('#scope-log > li', { hasText: '1 change received' });
  await received.locator('summary').click();
  await expect(received.locator('tbody tr', { hasText: 'GET' }).first()).toContainText('200');
  await expect(received.locator('tbody tr', { hasText: 'LIST' }).first()).toContainText(/\d bytes|\d kB/);
  await expect(received.locator('summary')).not.toContainText(' 0 bytes received');

  // A round while it is open shows up, and leaves an opened group open.
  await addTask(phone, 'Post the letter');
  await syncNow(phone);
  await laptop.evaluate(() => window.__todo.sync.syncNow());
  await expect(scope.locator('#scope-log summary', { hasText: /1 change received/ })).toHaveCount(2);
  await expect(scope.locator('#scope-log details[open]')).toHaveCount(1);
  await expect(received.last().locator('tbody')).toBeVisible();

  // As text, with nothing in it that should not be passed on.
  await scope.locator('#btn-scope-copy').click();
  const text = await scope.locator('#scope-text').inputValue();
  expect(text).toContain('todo-alternative sync scope, ');
  expect(text).toContain(`Storage: ${endpoint}/${bucket}/${folder}/`);
  expect(text).toMatch(/Phone, [0-9a-f-]{36}: \d+ objects?, .*Merged here: /);
  expect(text).toMatch(/Round \(setting up\): 1 change sent/);
  expect(text).toMatch(new RegExp(`PUT  ${folder}/[0-9a-f]{32}/[0-9a-f-]{36}/0000000001  200`));
  for (const secret of [credentials.secretAccessKey, credentials.accessKeyId, 'Signature', 'Water the plants', 'Feed the cat']) expect(text).not.toContain(secret);

  await scope.locator('#btn-scope-close').click();
  await expect(scope).toBeHidden();
  await expect(laptop.locator('#settings')).toBeVisible();
  expect(laptop.errors).toEqual([]);
  expect(phone.errors).toEqual([]);
});
