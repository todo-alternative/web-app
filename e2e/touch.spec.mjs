import { test, expect } from '@playwright/test';

// Dragging by touch: hold a row, then drag it (js/dnd.js). The touches are
// sent through the DevTools protocol, so the page sees real touch events.

test.use({ hasTouch: true });

const row = (page, title) => page.locator('#tasks li.task', { has: page.getByText(title, { exact: true }) });
const titles = (page) => page.locator('#tasks .task-title').allTextContents();
const nav = (page, name) => page.locator('.sidebar .nav-item', { has: page.getByText(name, { exact: true }) });

// Open a view from the sidebar, and wait until it is showing: the page
// switches views on the hashchange event that follows the click, and a task
// typed before then would go to the view it is leaving.
async function show(page, name) {
  await nav(page, name).click();
  await expect(nav(page, name)).toHaveAttribute('aria-current', 'page');
}

async function open(page, { width, height }) {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  await page.waitForSelector('html.ready');
}

async function addTasks(page, list, titlesTopFirst) {
  await page.evaluate(({ list, all }) => {
    const store = window.__todo.store;
    const listId = list && store.createList(list);
    for (const title of [...all].reverse()) store.addTask({ title, ...(listId ? { listId } : {}) });
  }, { list, all: titlesTopFirst });
}

// A point in an element: x across, y down, as fractions of its size.
async function at(locator, x = 0.5, y = 0.5) {
  const box = await locator.boundingBox();
  return { x: box.x + box.width * x, y: box.y + box.height * y };
}

// Touch `from`, hold it for `hold` ms, call whileHeld, move to `to` and lift.
async function touchDrag(page, from, to, { hold = 600, whileHeld } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  await send('touchStart', from);
  if (hold) await page.waitForTimeout(hold);
  if (whileHeld) await whileHeld();
  const steps = 10;
  for (let i = 1; i <= steps; i++) {
    await send('touchMove', { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
  }
  await send('touchEnd');
  await cdp.detach();
}

test.beforeEach(async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.errors = errors;
});

test.afterEach(async ({ page }) => {
  expect(page.errors, 'no console or page errors').toEqual([]);
});

test('on a phone, holding a task and dragging it reorders the list', async ({ page }) => {
  await open(page, { width: 400, height: 800 });
  await addTasks(page, null, ['A', 'B', 'C']);
  await show(page, 'Tasks');
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);

  // Held, the row is lifted, and the browser's menu does not come up.
  await touchDrag(page, await at(row(page, 'C')), await at(row(page, 'A'), 0.5, 0.2), {
    whileHeld: async () => {
      await expect(row(page, 'C')).toHaveClass(/dragging/);
      await expect(page.locator('.drag-ghost')).toHaveCount(1);
      // Not the browser's drag as well (Chrome on Android would start one).
      expect(await row(page, 'C').evaluate((li) => li.draggable)).toBe(false);
      const shown = await row(page, 'C').evaluate((li) =>
        li.querySelector('.task-body').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      expect(shown).toBe(false);
    },
  });
  await expect.poll(() => titles(page)).toEqual(['C', 'A', 'B']);
  await expect(page.locator('.drag-ghost')).toHaveCount(0);
  await expect(page.locator('.dragging, .drop-before, .drop-after, .drop-into')).toHaveCount(0);
  // Dropping is not a tap: the task did not open.
  await expect(page.locator('#detail')).toBeHidden();

  await touchDrag(page, await at(row(page, 'C')), await at(row(page, 'B'), 0.5, 0.8));
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);
});

test('a touch that moves before the hold is not a drag, and a tap still opens a task', async ({ page }) => {
  await open(page, { width: 400, height: 800 });
  await addTasks(page, null, ['A', 'B', 'C']);
  await show(page, 'Tasks');
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);

  await touchDrag(page, await at(row(page, 'C')), await at(row(page, 'A')), { hold: 0 });
  await page.waitForTimeout(600);
  expect(await titles(page)).toEqual(['A', 'B', 'C']);
  await expect(page.locator('.drag-ghost')).toHaveCount(0);

  const tap = await at(row(page, 'B'));
  await page.touchscreen.tap(tap.x, tap.y);
  await expect(page.locator('#detail')).toBeVisible();
  await expect(page.locator('#d-title')).toHaveValue('B');
});

test('My Day is arranged by touch too', async ({ page }) => {
  await open(page, { width: 400, height: 800 });
  await page.evaluate(() => {
    const store = window.__todo.store;
    for (const title of ['Y', 'X']) store.addTask({ title, myDay: true });
  });
  await show(page, 'My Day');
  await expect.poll(() => titles(page)).toEqual(['X', 'Y']);
  await touchDrag(page, await at(row(page, 'Y')), await at(row(page, 'X'), 0.5, 0.2));
  await expect.poll(() => titles(page)).toEqual(['Y', 'X']);
});

test('on a wide touch screen, a task can be dragged onto a list, and lists reordered', async ({ page }) => {
  await open(page, { width: 1100, height: 800 });
  await addTasks(page, 'Later', []);
  await page.evaluate(() => { for (const n of ['Two', 'Three']) window.__todo.store.createList(n); });
  await addTasks(page, null, ['A', 'B']);
  await show(page, 'Tasks');
  await expect.poll(() => titles(page)).toEqual(['A', 'B']);

  await touchDrag(page, await at(row(page, 'B')), await at(nav(page, 'Later')));
  await expect.poll(() => titles(page)).toEqual(['A']);
  await expect(nav(page, 'Later').locator('.nav-count')).toHaveText('1');

  await touchDrag(page, await at(row(page, 'A')), await at(nav(page, 'Important')));
  await expect(row(page, 'A').locator('.star')).toHaveAttribute('aria-pressed', 'true');

  const names = () => page.locator('#user-lists .nav-name').allTextContents();
  await expect.poll(names).toEqual(['Later', 'Two', 'Three']);
  await touchDrag(page, await at(nav(page, 'Three')), await at(nav(page, 'Later'), 0.5, 0.2));
  await expect.poll(names).toEqual(['Three', 'Later', 'Two']);
});

// As a phone's Chrome lays the page out (though the bug this guards against,
// the list scrolling under a lifted row, was only seen on a real phone).
test.describe('with mobile emulation', () => {
  test.use({ isMobile: true });

  test('the list stays still while a task is dragged in it', async ({ page }) => {
    await open(page, { width: 400, height: 700 });
    const all = Array.from({ length: 30 }, (_, i) => `Task ${i + 1}`);
    await addTasks(page, null, all);
    await show(page, 'Tasks');
    await expect.poll(() => titles(page)).toEqual(all);
    const scroller = page.locator('.main-scroll');
    await scroller.evaluate((el) => { el.scrollTop = 300; });
    // Every move once the row is lifted must be the page's to stop: a move the
    // browser has already given to scrolling moves the list instead.
    await page.evaluate(() => {
      window.__moves = [];
      document.addEventListener('touchmove', (e) => window.__moves.push(e.cancelable), { capture: true, passive: true });
    });
    const from = await at(row(page, 'Task 12'));
    await touchDrag(page, from, { x: from.x, y: from.y + 120 });
    expect(await page.evaluate(() => window.__moves)).not.toContain(false);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(300);
    await expect.poll(async () => (await titles(page)).indexOf('Task 12')).toBeGreaterThan(11);
  });
});
