import { test, expect } from '@playwright/test';

// The page's side of the Windows app (js/shell.js). The shell is played by a
// stand-in for WebView2's chrome.webview, installed before the page loads,
// which records what the page posts and can send the page messages.

async function openInShell(page) {
  await page.addInitScript(() => {
    const listeners = [];
    window.__shell = {
      received: [],
      send(data) { for (const fn of listeners) fn({ data }); },
    };
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(msg) { window.__shell.received.push(JSON.parse(JSON.stringify(msg))); },
      addEventListener(type, fn) { if (type === 'message') listeners.push(fn); },
      removeEventListener() {},
    };
  });
  await page.goto('/');
  await page.waitForSelector('html.ready');
}

const received = (page) => page.evaluate(() => window.__shell.received);
const send = (page, msg) => page.evaluate((m) => window.__shell.send(m), msg);
const lastReminders = async (page) => (await received(page)).filter((m) => m.type === 'reminders').at(-1)?.tasks;

test('in a browser the page does not look for a shell', async ({ page }) => {
  await page.goto('/');
  await page.waitForSelector('html.ready');
  expect(await page.evaluate(() => window.chrome?.webview)).toBeUndefined();
});

test('the page says it is ready and reports the open tasks with a reminder', async ({ page }) => {
  await openInShell(page);
  expect((await received(page))[0]).toEqual({ type: 'ready' });
  expect(await lastReminders(page)).toEqual([]);

  const at = Date.now() + 3_600_000;
  const id = await page.evaluate((at) => {
    const store = window.__todo.store;
    store.addTask({ title: 'No reminder' });
    const id = store.addTask({ title: 'Call the dentist' });
    store.setReminder(id, at);
    return id;
  }, at);
  await expect.poll(() => lastReminders(page)).toEqual([{ id, title: 'Call the dentist', reminder: at }]);

  // Completing a task takes it off the list: the shell then takes down its notification.
  await page.evaluate((id) => window.__todo.store.setCompleted(id, true), id);
  await expect.poll(() => lastReminders(page)).toEqual([]);
});

test("a notification's buttons complete and snooze the task, and clicking it opens the task", async ({ page }) => {
  await openInShell(page);
  const [a, b] = await page.evaluate(() => {
    const store = window.__todo.store;
    const a = store.addTask({ title: 'Water the plants' });
    const b = store.addTask({ title: 'Pay the gas bill' });
    store.setReminder(a, Date.now() - 1000);
    store.setReminder(b, Date.now() - 1000);
    return [a, b];
  });

  await send(page, { type: 'complete', taskId: a });
  await expect.poll(() => page.evaluate((id) => window.__todo.store.getTask(id).completed, a)).toBe(true);

  const before = Date.now();
  await send(page, { type: 'snooze', taskId: b });
  await expect.poll(() => page.evaluate((id) => window.__todo.store.getTask(id).reminder, b)).toBeGreaterThanOrEqual(before + 3_600_000);

  await send(page, { type: 'open', taskId: b });
  await expect(page.locator('#d-title')).toHaveValue('Pay the gas bill');

  // Ids that are not tasks are ignored.
  await send(page, { type: 'complete', taskId: 'no-such-task' });
  await send(page, { type: 'open' });
});

test('the reminder note says whether this computer will notify', async ({ page }) => {
  await openInShell(page);
  const id = await page.evaluate(() => {
    const store = window.__todo.store;
    const id = store.addTask({ title: 'Book the car in' });
    store.setReminder(id, Date.now() + 3_600_000);
    return id;
  });
  await send(page, { type: 'open', taskId: id });
  await expect(page.locator('#d-title')).toHaveValue('Book the car in');
  await send(page, { type: 'notifications', enabled: true });
  await expect(page.locator('#d-remind-note')).toHaveText(/This computer will notify you/);
  await send(page, { type: 'notifications', enabled: false });
  await expect(page.locator('#d-remind-note')).toHaveText(/Notifications are off for this app/);
});

test('asked to flush, the page answers once its changes are stored', async ({ page }) => {
  await openInShell(page);
  await page.evaluate(() => window.__todo.store.addTask({ title: 'Last thing before quitting' }));
  await send(page, { type: 'flush' });
  await expect.poll(async () => (await received(page)).some((m) => m.type === 'flushed')).toBe(true);
});
