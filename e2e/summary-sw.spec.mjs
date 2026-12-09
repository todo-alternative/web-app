import { test, expect } from '@playwright/test';

// The daily summary (js/summary.js) with real notifications, shown by the
// service worker. Playwright's usual headless browser refuses them all, so
// this runs in the full Chromium, which 'playwright install chromium' also
// installs.
test.use({ channel: 'chromium' });

test('with a service worker, the summary is shown through it, and a click on it opens Planned', async ({ page, context }) => {
  await context.grantPermissions(['notifications']);
  await page.clock.install({ time: new Date(2026, 11, 9, 8, 59) });
  await page.goto('/?sw');
  await page.waitForSelector('html.ready');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.evaluate(() => {
    const { store, flushed } = window.__todo;
    store.addTask({ title: 'Pay rent', dueDate: store.today() });
    return flushed();
  });
  await page.click('#btn-settings');
  await page.check('#summary-on');
  await page.click('.dialog-close button');
  await page.clock.runFor('02:00');
  const notices = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(({ title, body, tag }) => ({ title, body, tag })));
  await expect.poll(notices).toEqual([{ title: '1 task due today', body: 'Pay rent', tag: 'summary.2026-12-09' }]);

  await context.serviceWorkers()[0].evaluate(async () => {
    const [notification] = await self.registration.getNotifications();
    // A made-up click may not take the focus, which the browser reports.
    self.addEventListener('unhandledrejection', (e) => e.preventDefault());
    self.dispatchEvent(new NotificationEvent('notificationclick', { notification }));
  });
  await expect(page.locator('#view-title')).toHaveValue('Planned');
  await expect.poll(notices).toEqual([]);
});
