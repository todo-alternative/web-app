import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Each test gets a fresh browser profile, so it starts with no tasks.

async function open(page, path = '') {
  await page.goto(`/${path}`);
  await page.waitForSelector('html.ready');
}

async function addTask(page, title) {
  await page.fill('#new-task', title);
  await page.press('#new-task', 'Enter');
  await expect(row(page, title)).toBeVisible();
}

// Create a list and name it. The title field takes the focus once the new
// list is showing; typing before then would go nowhere.
async function newList(page, name) {
  await page.click('#btn-new-list');
  await expect(page.locator('#view-title')).toBeFocused();
  await expect(page.locator('#view-title')).toHaveValue('Untitled list');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(nav(page, name)).toHaveAttribute('aria-current', 'page');
}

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
const saved = (page) => page.evaluate(() => window.__todo.flushed());

test.beforeEach(async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.errors = errors;
  await open(page);
});

test.afterEach(async ({ page }) => {
  expect(page.errors, 'no console or page errors').toEqual([]);
});

test('tasks added in My Day are kept across a reload', async ({ page }) => {
  await expect(page.locator('#view-title')).toHaveValue('My Day');
  await expect(page.locator('#empty')).toContainText('Nothing in My Day yet');
  await addTask(page, 'Water the plants');
  await addTask(page, 'Call the bank');
  expect(await titles(page)).toEqual(['Call the bank', 'Water the plants']);
  await expect(nav(page, 'My Day').locator('.nav-count')).toHaveText('2');
  await expect(nav(page, 'Tasks').locator('.nav-count')).toHaveText('2');
  await expect(nav(page, 'Important').locator('.nav-count')).toHaveText('');

  await saved(page);
  await page.reload();
  await page.waitForSelector('html.ready');
  expect(await titles(page)).toEqual(['Call the bank', 'Water the plants']);
});

test('completing a task moves it under Completed, which can be collapsed', async ({ page }) => {
  await addTask(page, 'One');
  await addTask(page, 'Two');
  await row(page, 'One').getByRole('checkbox').click();
  await expect(row(page, 'One')).toHaveClass(/completed/);
  const toggle = page.locator('.group-toggle');
  await expect(toggle).toContainText('Completed');
  await expect(toggle.locator('.group-count')).toHaveText('1');
  expect(await titles(page)).toEqual(['Two', 'One']);
  await expect(nav(page, 'My Day').locator('.nav-count')).toHaveText('1');

  await toggle.click();
  await expect(row(page, 'One')).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('html.ready');
  await expect(page.locator('.group-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.group-toggle').click();
  await row(page, 'One').getByRole('checkbox').click();
  await expect(page.locator('.group-toggle')).toHaveCount(0);
  expect(await titles(page)).toEqual(['Two', 'One']);
});

test('starred tasks show in Important', async ({ page }) => {
  await addTask(page, 'Ordinary');
  await addTask(page, 'Urgent');
  await row(page, 'Urgent').locator('.star').click();
  await show(page, 'Important');
  await expect(page.locator('#view-title')).toHaveValue('Important');
  expect(await titles(page)).toEqual(['Urgent']);
  await addTask(page, 'Added here');
  await expect(row(page, 'Added here').locator('.star')).toHaveAttribute('aria-pressed', 'true');
  await row(page, 'Urgent').locator('.star').click();
  await expect(row(page, 'Urgent')).toHaveCount(0);
});

test('lists can be created, renamed and deleted', async ({ page }) => {
  const title = page.locator('#view-title');
  await newList(page, 'Groceries');
  await addTask(page, 'Milk');
  await expect(nav(page, 'Groceries').locator('.nav-count')).toHaveText('1');
  await expect(row(page, 'Milk').locator('.task-meta')).toHaveText('');

  await title.fill('Shopping');
  await title.press('Enter');
  await expect(nav(page, 'Shopping')).toBeVisible();
  await show(page, 'Tasks');
  await expect(row(page, 'Milk')).toHaveCount(0);
  await expect(title).toHaveJSProperty('readOnly', true);

  await show(page, 'Shopping');
  page.once('dialog', (d) => {
    expect(d.message()).toContain('"Shopping" and the task in it');
    d.accept();
  });
  await page.click('#btn-delete-list');
  await expect(nav(page, 'Shopping')).toHaveCount(0);
  await expect(title).toHaveValue('My Day');
  await page.goto('/#/v/planned');
  await expect(page.locator('#empty')).toBeVisible();
});

test('task details: steps, My Day, reminder, due date, list, note, delete', async ({ page }) => {
  await newList(page, 'Trips');
  await show(page, 'Tasks');
  await addTask(page, 'Plan trip');
  await row(page, 'Plan trip').locator('.task-body').click();
  const detail = page.locator('#detail');
  await expect(detail).toBeVisible();
  await expect(page.locator('#d-title')).toHaveValue('Plan trip');
  await expect(page.locator('#d-created')).toHaveText('Created just now');

  // Title
  await page.fill('#d-title', 'Plan the trip');
  await page.press('#d-title', 'Enter');
  await expect(row(page, 'Plan the trip')).toBeVisible();

  // Steps
  for (const step of ['Flights', 'Hotel']) {
    await page.fill('#d-new-step', step);
    await page.press('#d-new-step', 'Enter');
  }
  await expect(page.locator('#d-steps .step')).toHaveCount(2);
  await page.locator('#d-steps .step').first().getByRole('checkbox').click();
  await expect(row(page, 'Plan the trip').locator('.task-meta')).toContainText('1 of 2');
  await page.locator('#d-steps .step').nth(1).locator('.step-delete').click();
  await expect(row(page, 'Plan the trip').locator('.task-meta')).toContainText('1 of 1');

  // My Day
  await page.click('#d-myday');
  await expect(page.locator('#d-myday-label')).toHaveText('Added to My Day');
  await expect(row(page, 'Plan the trip').locator('.task-meta')).toContainText('My Day');
  await page.click('#d-myday-clear');
  await expect(page.locator('#d-myday-label')).toHaveText('Add to My Day');

  // Reminder: set and shown here, delivered by the phone apps
  await expect(page.locator('#d-remind-note')).toBeHidden();
  await page.click('#d-remind-chips button[data-when="tomorrow"]');
  await expect(page.locator('#d-remind-label')).toHaveText('Remind me Tomorrow, 9:00 AM');
  await expect(page.locator('#d-remind-note')).toContainText('will not notify you');
  await expect(page.locator('#d-remind-chips')).toBeHidden();
  await expect(row(page, 'Plan the trip').locator('.task-meta')).toContainText('Tomorrow, 9:00 AM');
  const tomorrowAt9 = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); });
  expect(await page.evaluate(() => window.__todo.store.reminders().map((t) => t.reminder))).toEqual([tomorrowAt9]);
  await page.fill('#d-remind', '2020-01-15T08:30');
  await expect(page.locator('#d-remind-label')).toHaveText('Reminder was Wed, Jan 15, 2020, 8:30 AM');
  await expect(page.locator('#d-remind-row')).toHaveClass(/passed/);
  await expect(row(page, 'Plan the trip').locator('.task-meta')).not.toContainText('8:30');
  await page.click('#d-remind-clear');
  await expect(page.locator('#d-remind-label')).toHaveText('Remind me');
  await expect(page.locator('#d-remind-chips')).toBeVisible();
  expect(await page.evaluate(() => window.__todo.store.reminders().length)).toBe(0);

  // Due date
  await page.click('#d-due-chips button[data-days="1"]');
  await expect(page.locator('#d-due-label')).toHaveText('Due Tomorrow');
  await expect(nav(page, 'Planned').locator('.nav-count')).toHaveText('1');
  await page.fill('#d-due', '2020-01-15');
  await expect(page.locator('#d-due-label')).toHaveText('Due Wed, Jan 15, 2020');
  await expect(page.locator('#d-due-row')).toHaveClass(/overdue/);
  await page.click('#d-due-clear');
  await expect(page.locator('#d-due-label')).toHaveText('Add due date');

  // Note: saved without leaving the field
  await page.fill('#d-note', 'Check passport expiry');
  await expect(row(page, 'Plan the trip').locator('.task-meta')).toContainText('Note');

  // Move to another list: the view follows the task
  await page.selectOption('#d-list', { label: 'Trips' });
  await expect(page.locator('#view-title')).toHaveValue('Trips');
  await expect(detail).toBeVisible();
  await expect(row(page, 'Plan the trip')).toBeVisible();

  // Everything is still there after a reload
  await saved(page);
  await page.reload();
  await page.waitForSelector('html.ready');
  await expect(page.locator('#d-title')).toHaveValue('Plan the trip');
  await expect(page.locator('#d-note')).toHaveValue('Check passport expiry');
  await expect(page.locator('#d-steps .step-title')).toHaveValue('Flights');

  // Escape closes the panel; delete removes the task
  await page.locator('.main-scroll').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
  await row(page, 'Plan the trip').locator('.task-body').click();
  page.once('dialog', (d) => d.accept());
  await page.click('#d-delete');
  await expect(detail).toBeHidden();
  await expect(row(page, 'Plan the trip')).toHaveCount(0);
});

test('a repeating task: set its rule, complete it, and the next one is due', async ({ page }) => {
  await show(page, 'Tasks');
  await addTask(page, 'Water the plants');
  await row(page, 'Water the plants').locator('.task-body').click();
  await page.fill('#d-new-step', 'Check the soil');
  await page.press('#d-new-step', 'Enter');
  await page.locator('#d-steps .step').first().getByRole('checkbox').click();
  await expect(row(page, 'Water the plants').locator('.task-meta')).toContainText('1 of 1');

  // A shortcut. With no due date, the task becomes due today.
  await expect(page.locator('#d-repeat-label')).toHaveText('Repeat');
  await expect(page.locator('#d-repeat-next')).toBeHidden();
  await page.click('#d-repeat-chips button[data-preset="daily"]');
  await expect(page.locator('#d-repeat-label')).toHaveText('Daily');
  await expect(page.locator('#d-due-label')).toHaveText('Due Today');
  await expect(page.locator('#d-repeat-chips')).toBeHidden();
  await expect(page.locator('#d-repeat-next')).toHaveText('Once this is completed, the next is due tomorrow.');
  await expect(row(page, 'Water the plants').locator('.task-meta .repeats')).toHaveAttribute('title', 'Repeats: Daily');

  // Custom: every 2 weeks on Monday and Thursday, from Wednesday 15 January.
  await page.fill('#d-due', '2020-01-15');
  await expect(page.locator('#d-due-label')).toHaveText('Due Wed, Jan 15, 2020');
  await page.click('#d-repeat');
  await expect(page.locator('#d-repeat-custom')).toBeVisible();
  await expect(page.locator('#d-repeat-unit')).toHaveValue('day');
  await page.selectOption('#d-repeat-unit', 'week');
  // A week's days: none chosen yet, as the rule was daily.
  await expect(page.locator('#d-repeat-days button[aria-pressed="true"]')).toHaveCount(0);
  await page.fill('#d-repeat-interval', '0');
  await page.click('#d-repeat-custom button[type="submit"]');
  await expect(page.locator('#d-repeat-custom')).toBeVisible(); // not a usable interval
  await page.fill('#d-repeat-interval', '2');
  await expect(page.locator('#d-repeat-unit option[value="week"]')).toHaveText('weeks');
  await page.click('#d-repeat-days button[data-day="1"]');
  await page.click('#d-repeat-days button[data-day="4"]');
  await page.click('#d-repeat-custom button[type="submit"]');
  await expect(page.locator('#d-repeat-custom')).toBeHidden();
  await expect(page.locator('#d-repeat-label')).toHaveText('Every 2 weeks on Mon, Thu');
  await expect(page.locator('#d-repeat-next')).toHaveText('Once this is completed, the next is due Thu, Jan 16, 2020.');

  // Cancel leaves the rule as it was; the clear button stops the repeating.
  await page.click('#d-repeat');
  await page.fill('#d-repeat-interval', '5');
  await page.click('#d-repeat-cancel');
  await expect(page.locator('#d-repeat-label')).toHaveText('Every 2 weeks on Mon, Thu');
  await page.click('#d-repeat-clear');
  await expect(page.locator('#d-repeat-label')).toHaveText('Repeat');
  await expect(page.locator('#d-repeat-chips')).toBeVisible();
  await expect(page.locator('#d-due-label')).toHaveText('Due Wed, Jan 15, 2020');
  await expect(row(page, 'Water the plants').locator('.task-meta .repeats')).toHaveCount(0);

  // Weekdays: Wednesday's next is Thursday.
  await page.click('#d-repeat-chips button[data-preset="weekdays"]');
  await expect(page.locator('#d-repeat-label')).toHaveText('Weekdays');

  // Completing it creates the next occurrence, due Thursday, its step not done.
  await page.click('#d-check');
  const open = page.locator('#tasks li.task:not(.completed)', { has: page.getByText('Water the plants', { exact: true }) });
  await expect(open).toHaveCount(1);
  await expect(open.locator('.task-meta')).toContainText('Thu, Jan 16, 2020');
  await expect(open.locator('.task-meta')).toContainText('0 of 1');
  await expect(open.locator('.task-meta .repeats')).toHaveCount(1);
  // The completed one keeps its date, and no longer shows the mark.
  const done = page.locator('#tasks li.task.completed', { has: page.getByText('Water the plants', { exact: true }) });
  await expect(done.locator('.task-meta')).toContainText('Wed, Jan 15, 2020');
  await expect(done.locator('.task-meta .repeats')).toHaveCount(0);
  await expect(page.locator('#d-repeat-next')).toBeHidden();

  await open.locator('.task-body').click();
  await expect(page.locator('#d-repeat-label')).toHaveText('Weekdays');
  await expect(page.locator('#d-due-label')).toHaveText('Due Thu, Jan 16, 2020');
  await expect(page.locator('#d-steps .step').first().getByRole('checkbox')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#d-repeat-next')).toHaveText('Once this is completed, the next is due Fri, Jan 17, 2020.');

  // Clearing the due date stops it repeating.
  await page.click('#d-due-clear');
  await expect(page.locator('#d-repeat-label')).toHaveText('Repeat');
  await expect(page.locator('#d-due-label')).toHaveText('Add due date');
});

test('Planned groups tasks by when they are due', async ({ page }) => {
  await page.evaluate(() => {
    const { store } = window.__todo;
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    store.addTask({ title: 'Next month', dueDate: day(30) });
    store.addTask({ title: 'Late', dueDate: day(-3) });
    store.addTask({ title: 'Tomorrow thing', dueDate: day(1) });
    store.addTask({ title: 'No date' });
  });
  await show(page, 'Planned');
  await expect(page.locator('#tasks > li')).toHaveText([/Earlier/, /Late/, /Tomorrow/, /Tomorrow thing/, /Later/, /Next month/]);
  await expect(row(page, 'Late').locator('.overdue')).toBeVisible();
  await addTask(page, 'Due now');
  await expect(page.locator('#tasks > li').nth(2)).toHaveText('Today');
  await expect(row(page, 'Due now').locator('.task-meta')).toContainText('Today');
});

test('My Day suggests unfinished tasks from yesterday, and tasks with dates', async ({ page }) => {
  await page.evaluate(() => {
    const { store } = window.__todo;
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    // Left in My Day yesterday: what another day's session would have written.
    const left = store.addTask({ title: 'Left from yesterday' });
    store.replica.commit([{ id: left, type: 'task', fields: { myDay: day(-1) } }]);
    store.addTask({ title: 'Was late', dueDate: day(-2) });
    for (let i = 1; i <= 9; i++) store.addTask({ title: `Due in ${i}`, dueDate: day(i) });
  });
  const pane = page.locator('#suggestions');
  const srow = (title) => pane.locator('li.task', { has: page.getByText(title, { exact: true }) });

  // An empty My Day offers them.
  await page.click('#suggest-prompt');
  await expect(pane).toBeVisible();
  await expect(page.locator('#suggest-prompt')).toBeHidden();
  await expect(page.locator('#s-list > li.group')).toHaveText(['Yesterday', 'Overdue', 'Upcoming', 'Show 2 more']);
  await expect(srow('Left from yesterday').locator('.task-meta')).toHaveText('Tasks');
  await expect(srow('Due in 7')).toBeVisible();
  await expect(srow('Due in 8')).toHaveCount(0);
  await page.click('.group-more');
  await expect(srow('Due in 9')).toBeVisible();

  await srow('Left from yesterday').locator('.add-myday').click();
  await expect(row(page, 'Left from yesterday')).toBeVisible();
  await expect(srow('Left from yesterday')).toHaveCount(0);
  await expect(page.locator('#s-list > li.group').first()).toHaveText('Overdue');
  await expect(pane.locator('.add-myday').first()).toBeFocused();

  await srow('Was late').locator('.check').click();
  await expect(srow('Was late')).toHaveCount(0);
  await expect(page.locator('#s-list > li.group')).toHaveText(['Upcoming']);

  // The header button closes them, and so does Escape.
  await page.click('#btn-suggestions');
  await expect(pane).toBeHidden();
  await expect(page.locator('#suggest-prompt')).toBeHidden(); // My Day is not empty now
  await page.click('#btn-suggestions');
  await expect(pane).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pane).toBeHidden();
  await show(page, 'Tasks');
  await expect(page.locator('#btn-suggestions')).toBeHidden();

  // On a phone they are a sheet over My Day; tapping outside closes it.
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto('/#/v/myday/suggestions');
  await expect(pane).toBeVisible();
  await expect(page.locator('.main')).toBeVisible();
  await page.mouse.click(200, 50);
  await expect(pane).toBeHidden();
  await expect(page.locator('#view-title')).toHaveValue('My Day');
});

test('search finds tasks by title, note and step', async ({ page }) => {
  await page.evaluate(() => {
    const { store } = window.__todo;
    store.addTask({ title: 'Buy milk' });
    store.addTask({ title: 'Errands', note: 'Milk, eggs' });
    store.addStep(store.addTask({ title: 'Baking' }), 'Warm the milk');
    store.addTask({ title: 'Unrelated' });
  });
  await page.click('#nav-search');
  await expect(page.locator('#search-input')).toBeFocused();
  await expect(page.locator('#add-task')).toBeHidden();
  await expect(page.locator('#empty')).toContainText('Type to search');
  await page.keyboard.type('milk');
  await expect(page.locator('#tasks li.task')).toHaveCount(3);
  await page.keyboard.type('shake');
  await expect(page.locator('#empty')).toHaveText('No tasks match your search.');
  await page.fill('#search-input', 'eggs');
  await row(page, 'Errands').locator('.task-body').click();
  await expect(page.locator('#d-note')).toHaveValue('Milk, eggs');
  await expect(page.locator('#search-input')).toHaveValue('eggs');
});

test('tasks can be dragged to reorder and onto another list', async ({ page }) => {
  await newList(page, 'Later');
  await show(page, 'Tasks');
  for (const t of ['C', 'B', 'A']) await addTask(page, t);
  expect(await titles(page)).toEqual(['A', 'B', 'C']);

  await row(page, 'C').dragTo(row(page, 'A'), { targetPosition: { x: 200, y: 5 } });
  await expect.poll(() => titles(page)).toEqual(['C', 'A', 'B']);
  await row(page, 'C').dragTo(row(page, 'B'), { targetPosition: { x: 200, y: 50 } });
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);

  await row(page, 'B').dragTo(nav(page, 'Later'));
  await expect.poll(() => titles(page)).toEqual(['A', 'C']);
  await expect(nav(page, 'Later').locator('.nav-count')).toHaveText('1');
  await row(page, 'A').dragTo(nav(page, 'Important'));
  await expect(row(page, 'A').locator('.star')).toHaveAttribute('aria-pressed', 'true');

  await saved(page);
  await page.reload();
  await page.waitForSelector('html.ready');
  expect(await titles(page)).toEqual(['A', 'C']);
});

test('My Day is arranged by dragging, without disturbing the lists', async ({ page }) => {
  await show(page, 'Tasks');
  for (const t of ['C', 'B', 'A']) await addTask(page, t);
  await show(page, 'My Day');
  for (const t of ['Y', 'X']) await addTask(page, t);
  expect(await titles(page)).toEqual(['X', 'Y']);

  await row(page, 'Y').dragTo(row(page, 'X'), { targetPosition: { x: 200, y: 5 } });
  await expect.poll(() => titles(page)).toEqual(['Y', 'X']);

  // A task added from its list goes to the top, and can then be placed.
  await show(page, 'Tasks');
  await expect.poll(() => titles(page)).toEqual(['X', 'Y', 'A', 'B', 'C']);
  await row(page, 'C').locator('.task-body').click();
  await page.click('#d-myday');
  await show(page, 'My Day');
  await expect.poll(() => titles(page)).toEqual(['C', 'Y', 'X']);
  await row(page, 'C').dragTo(row(page, 'X'), { targetPosition: { x: 200, y: 50 } });
  await expect.poll(() => titles(page)).toEqual(['Y', 'X', 'C']);

  // The list is as it was, and so is My Day after a reload.
  await show(page, 'Tasks');
  await expect.poll(() => titles(page)).toEqual(['X', 'Y', 'A', 'B', 'C']);
  await saved(page);
  await page.reload();
  await page.waitForSelector('html.ready');
  await show(page, 'My Day');
  await expect.poll(() => titles(page)).toEqual(['Y', 'X', 'C']);
});

test('lists can be dragged to reorder', async ({ page }) => {
  await page.evaluate(() => { for (const n of ['One', 'Two', 'Three']) window.__todo.store.createList(n); });
  const names = () => page.locator('#user-lists .nav-name').allTextContents();
  await expect.poll(names).toEqual(['One', 'Two', 'Three']);
  await page.locator('#user-lists li', { hasText: 'Three' }).dragTo(page.locator('#user-lists li', { hasText: 'One' }), { targetPosition: { x: 100, y: 4 } });
  await expect.poll(names).toEqual(['Three', 'One', 'Two']);
});

// The user's lists as shown, with those in a group indented.
const sidebarRows = (page) => page.locator('#user-lists li:not(.nav-end)').evaluateAll((rows) =>
  rows.map((li) => `${li.classList.contains('in-group') ? '  ' : ''}${li.querySelector('.nav-name').textContent}`));
const userRow = (page, name) => page.locator('#user-lists li', { has: page.getByText(name, { exact: true }) });

test('groups: make, rename, choose for a list, collapse, delete', async ({ page }) => {
  await newList(page, 'Garden');
  await expect(page.locator('#list-group-part')).toBeHidden();
  await page.click('#btn-new-group');
  await page.keyboard.type('House');
  await page.keyboard.press('Enter');
  await expect.poll(() => sidebarRows(page)).toEqual(['Garden', 'House']);
  await page.click('#btn-new-group');
  await page.keyboard.press('Escape');
  await expect(nav(page, 'Garden')).toHaveAttribute('aria-current', 'page');
  expect(await sidebarRows(page)).toEqual(['Garden', 'House']);

  await page.locator('#list-group').selectOption({ label: 'House' });
  await expect.poll(() => sidebarRows(page)).toEqual(['House', '  Garden']);
  await addTask(page, 'Dig');
  await row(page, 'Dig').locator('.task-body').click();
  await expect(page.locator('#detail optgroup[label="House"] option')).toHaveText(['Garden']);

  const house = page.getByRole('button', { name: 'House', exact: true });
  await house.click();
  await expect(house).toHaveAttribute('aria-expanded', 'false');
  expect(await sidebarRows(page)).toEqual(['House']);
  await saved(page);
  await page.reload();
  await page.waitForSelector('html.ready');
  await expect.poll(() => sidebarRows(page)).toEqual(['House']);
  await house.press('Enter');
  await expect.poll(() => sidebarRows(page)).toEqual(['House', '  Garden']);

  await page.getByRole('button', { name: 'Edit group: House' }).click();
  await page.fill('#group-name', 'Home');
  await page.click('#group-save');
  await expect.poll(() => sidebarRows(page)).toEqual(['Home', '  Garden']);
  await page.getByRole('button', { name: 'Edit group: Home' }).click();
  await page.click('#group-delete');
  await expect.poll(() => sidebarRows(page)).toEqual(['Garden']);
  await expect(page.locator('#list-group-part')).toBeHidden();
  await expect(row(page, 'Dig')).toBeVisible();
});

test('groups: lists are dragged in, out and within, and groups among the lists', async ({ page }) => {
  await page.evaluate(() => {
    const { store } = window.__todo;
    for (const n of ['One', 'Two', 'Three']) store.createList(n);
    store.createGroup('House');
  });
  await expect.poll(() => sidebarRows(page)).toEqual(['One', 'Two', 'Three', 'House']);
  const drag = (what, onto, y) => userRow(page, what).dragTo(typeof onto === 'string' ? userRow(page, onto) : onto, { targetPosition: { x: 100, y } });
  const [TOP, MIDDLE, BOTTOM] = [3, 22, 41];

  await drag('One', 'House', MIDDLE);
  await expect.poll(() => sidebarRows(page)).toEqual(['Two', 'Three', 'House', '  One']);
  await drag('Two', 'One', TOP);
  await expect.poll(() => sidebarRows(page)).toEqual(['Three', 'House', '  Two', '  One']);
  await drag('Two', 'One', BOTTOM);
  await expect.poll(() => sidebarRows(page)).toEqual(['Three', 'House', '  One', '  Two']);
  await drag('One', page.locator('#user-lists .nav-end'), 10);
  await expect.poll(() => sidebarRows(page)).toEqual(['Three', 'House', '  Two', 'One']);
  await drag('House', 'One', BOTTOM);
  await expect.poll(() => sidebarRows(page)).toEqual(['Three', 'One', 'House', '  Two']);
  await drag('House', 'Three', TOP);
  await expect.poll(() => sidebarRows(page)).toEqual(['House', '  Two', 'Three', 'One']);
  await drag('One', 'House', TOP);
  await expect.poll(() => sidebarRows(page)).toEqual(['One', 'House', '  Two', 'Three']);
  await drag('One', 'Two', BOTTOM);
  await expect.poll(() => sidebarRows(page)).toEqual(['House', '  Two', '  One', 'Three']);

  // Into and after a collapsed group.
  await page.getByRole('button', { name: 'House', exact: true }).click();
  await drag('Three', 'House', MIDDLE);
  await expect.poll(() => sidebarRows(page)).toEqual(['House']);
  await page.getByRole('button', { name: 'House', exact: true }).click();
  await expect.poll(() => sidebarRows(page)).toEqual(['House', '  Two', '  One', '  Three']);

  // A task dropped on a list in a group goes there; on a group, nowhere.
  await show(page, 'Tasks');
  await addTask(page, 'Dig');
  await row(page, 'Dig').dragTo(userRow(page, 'House'));
  await expect(row(page, 'Dig')).toBeVisible();
  await row(page, 'Dig').dragTo(userRow(page, 'Two'));
  await expect(row(page, 'Dig')).toHaveCount(0);
  await expect(nav(page, 'Two').locator('.nav-count')).toHaveText('1');
});

test('on a phone the lists, a list and a task are separate screens', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await page.evaluate(() => window.__todo.store.addTask({ title: 'Pocket task' }));
  const sidebar = page.locator('.sidebar');
  const main = page.locator('.main');
  const detail = page.locator('#detail');
  await expect(sidebar).toBeVisible();
  await expect(main).toBeHidden();

  await show(page, 'Tasks');
  await expect(main).toBeVisible();
  await expect(sidebar).toBeHidden();
  await row(page, 'Pocket task').locator('.task-body').click();
  await expect(detail).toBeVisible();
  await expect(main).toBeHidden();

  await page.click('#d-close');
  await expect(main).toBeVisible();
  await page.goBack(); // back to the task
  await expect(detail).toBeVisible();
  await page.goBack();
  await page.click('.main .back');
  await expect(sidebar).toBeVisible();
  await page.click('#btn-new-list');
  await expect(main).toBeVisible();
  await expect(page.locator('#view-title')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('links to things that no longer exist fall back sensibly', async ({ page }) => {
  await page.goto('/#/v/no-such-list');
  await expect(page.locator('#view-title')).toHaveValue('My Day');
  expect(new URL(page.url()).hash).toBe('#/');
  await page.goto('/#/v/inbox/t/no-such-task');
  await expect(page.locator('#view-title')).toHaveValue('Tasks');
  await expect(page.locator('#detail')).toBeHidden();
  expect(new URL(page.url()).hash).toBe('#/v/inbox');
});

test('two tabs stay in step', async ({ page, context }) => {
  const other = await context.newPage();
  await open(other);
  await addTask(page, 'From the first tab');
  await expect(row(other, 'From the first tab')).toBeVisible();
  await row(other, 'From the first tab').getByRole('checkbox').click();
  await expect(row(page, 'From the first tab')).toHaveClass(/completed/);
});

test('a backup can be exported and imported into another browser', async ({ page, browser }, testInfo) => {
  await addTask(page, 'Carry me over');
  await row(page, 'Carry me over').locator('.star').click();
  await page.click('#btn-settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  expect(download.suggestedFilename()).toMatch(/^todo-alternative-\d{4}-\d\d-\d\d\.json$/);
  const file = testInfo.outputPath('backup.json');
  await download.saveAs(file);
  expect(JSON.parse(await readFile(file, 'utf8')).format).toBe('todo-alternative-export');

  const context = await browser.newContext();
  const fresh = await context.newPage();
  await open(fresh, '#/v/important');
  await expect(fresh.locator('#tasks li.task')).toHaveCount(0);
  await fresh.click('#btn-settings');
  await fresh.setInputFiles('#import-file', file);
  await expect(fresh.locator('#import-result')).toContainText('1 item was added');
  await fresh.setInputFiles('#import-file', file);
  await expect(fresh.locator('#import-result')).toContainText('already here');
  await fresh.setInputFiles('#import-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"hello": 1}') });
  await expect(fresh.locator('#import-result')).toContainText('Could not import');
  await fresh.click('.dialog-close button');
  await expect(row(fresh, 'Carry me over')).toBeVisible();
  await context.close();
});

test('the app opens and works with no network', async ({ page, context }) => {
  await open(page, '?sw');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await addTask(page, 'Written online');
  await saved(page);

  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('html.ready');
  await expect(row(page, 'Written online')).toBeVisible();
  await addTask(page, 'Written offline');
  await row(page, 'Written offline').locator('.task-body').click();
  await expect(page.locator('#d-title')).toHaveValue('Written offline');
  page.errors.length = 0; // failed background refreshes are logged by the browser
});
