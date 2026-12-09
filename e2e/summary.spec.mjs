import { test, expect } from '@playwright/test';

// The daily summary of tasks due (js/summary.js). The clock is Playwright's.
// Without a service worker the page shows the notification itself, through a
// stand-in for Notification that records it.

async function standIn(page, { permission = 'default', answer = 'granted' } = {}) {
  await page.addInitScript(({ permission, answer }) => {
    window.__shown = [];
    window.Notification = class {
      static permission = sessionStorage.getItem('permission') ?? permission;
      static async requestPermission() {
        sessionStorage.setItem('permission', answer);
        return (this.permission = answer);
      }
      constructor(title, options) { window.__shown.push({ title, body: options.body, notification: this }); }
      close() {}
    };
  }, { permission, answer });
}

async function open(page, path = '') {
  await page.goto(`/${path}`);
  await page.waitForSelector('html.ready');
}

const shown = (page) => page.evaluate(() => window.__shown.map(({ title, body }) => ({ title, body })));
const addDueToday = (page, title) => page.evaluate((title) => {
  const { store, flushed } = window.__todo;
  store.addTask({ title, dueDate: store.today() });
  return flushed();
}, title);

async function turnOn(page, time) {
  await page.click('#btn-settings');
  await expect(page.locator('#summary-time-row')).toBeHidden();
  await page.check('#summary-on');
  await expect(page.locator('#summary-time')).toHaveValue('09:00');
  if (time) await page.fill('#summary-time', time);
  await page.click('.dialog-close button');
}

test('the summary comes once, at its time, and clicking it opens Planned', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 9, 8, 0) });
  await standIn(page);
  await open(page);
  await addDueToday(page, 'Pay rent');
  await turnOn(page, '08:30');

  await page.clock.runFor('29:00');
  expect(await shown(page)).toEqual([]);
  await page.clock.runFor('02:00');
  await expect.poll(() => shown(page)).toEqual([{ title: '1 task due today', body: 'Pay rent' }]);
  await page.clock.runFor('01:00:00');
  expect(await shown(page)).toHaveLength(1);

  await page.evaluate(() => window.__shown[0].notification.onclick());
  await expect(page.locator('#view-title')).toHaveValue('Planned');
});

test('if the app was closed at the time, the summary comes when it is opened, once', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 9, 8, 0) });
  await standIn(page);
  await open(page);
  await addDueToday(page, 'Pay rent');
  await turnOn(page);

  await page.goto('about:blank');
  await page.clock.setSystemTime(new Date(2026, 11, 9, 14, 0));
  await open(page);
  await expect.poll(() => shown(page)).toHaveLength(1);
  await page.reload();
  await page.waitForSelector('html.ready');
  await page.clock.runFor('02:00');
  expect(await shown(page)).toEqual([]);
});

test('two tabs show one summary between them', async ({ page, context }) => {
  const other = await context.newPage();
  for (const p of [page, other]) {
    await p.clock.install({ time: new Date(2026, 11, 9, 8, 59) });
    await standIn(p, { permission: 'granted' });
    await open(p);
  }
  await addDueToday(page, 'Pay rent');
  await turnOn(page);
  await Promise.all([page.clock.runFor('03:00'), other.clock.runFor('03:00')]);
  const count = async () => (await shown(page)).length + (await shown(other)).length;
  await expect.poll(count).toBe(1);
  await Promise.all([page.clock.runFor('03:00'), other.clock.runFor('03:00')]);
  expect(await count()).toBe(1);
});

test('it stays off, and says why, when notifications are refused', async ({ page }) => {
  await standIn(page, { answer: 'denied' });
  await open(page);
  await page.click('#btn-settings');
  await page.locator('#summary-on').click();
  await expect(page.locator('#summary-problem')).toContainText('Notifications are not allowed');
  await expect(page.locator('#summary-on')).not.toBeChecked();
  await expect(page.locator('#summary-time-row')).toBeHidden();
});

test('the Windows app does not offer it', async ({ page }) => {
  await page.addInitScript(() => {
    window.chrome = window.chrome || {};
    window.chrome.webview = { postMessage() {}, addEventListener() {}, removeEventListener() {} };
  });
  await open(page);
  await page.click('#btn-settings');
  await expect(page.locator('#btn-export')).toBeVisible();
  await expect(page.locator('#summary-setting')).toBeHidden();
});
