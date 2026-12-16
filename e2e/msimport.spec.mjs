import { test, expect } from '@playwright/test';

// A made-up export in the shape the To Do web app stores (see store-js).
const utc = (date_time) => ({ date_time, time_zone: 'UTC' });
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function makeDump({ completed = 6 } = {}) {
  let n = 0;
  const task = (over) => {
    n++;
    return {
      id: `TASK-${n}`, remote_id: `TASK-${n}`, list_id: 'inbox', title: `Task ${n}`, note: '', importance: 0, completed: false,
      created_at: utc('2026-03-01T10:00:00.000'), last_modified_at: utc('2026-03-01T10:00:00.000'), position: 1000 - n,
      reminder: { reminder_type: 'None' }, ...over,
    };
  };
  const tasks = [
    task({ title: 'Call the plumber', committed_day: { date_time: daysAgo(0), time_zone: 'America/Denver' }, note: '<html><body><div class="PlainText">Ask about the boiler<br>\r\nand the tap</div></body></html>' }),
    task({ title: 'Renew insurance', due_date: utc(daysAgo(-5)), importance: 100 }),
    task({ title: 'Pack', list_id: 'LIST-TRIP' }),
    task({ title: 'Water plants', recurrence: { type: 'Daily', interval: 2 } }),
  ];
  for (let i = 0; i < completed; i++) {
    const age = i < 3 ? i + 1 : 200 + i;
    tasks.push(task({ title: `Finished ${i + 1}`, completed: true, completed_at: utc(`${daysAgo(age)}T00:00:00.0000000`) }));
  }
  return {
    todo_test: {
      lists: [
        { id: 'inbox', remote_id: 'INBOX', title: 'Tasks', position: 900, is_default_folder: true },
        { id: 'LIST-TRIP', remote_id: 'LIST-TRIP', title: 'Trip', position: 800 },
        { id: 'LIST-EMPTY', remote_id: 'LIST-EMPTY', title: 'Someday', position: 700 },
      ],
      tasks,
      steps: [{ id: 's1', remote_id: 's1', task_id: 'TASK-3', title: 'Passport', completed: false, position: 1, created_at: utc('2026-03-01T10:00:00.000') }],
      linkedEntities: [],
    },
  };
}

const asFile = (data, name = 'microsoft-todo-export.json') => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const row = (page, title) => page.locator('#tasks li.task', { has: page.getByText(title, { exact: true }) });
const nav = (page, name) => page.locator('.sidebar .nav-item', { has: page.getByText(name, { exact: true }) });

// Open a view from the sidebar, and wait until it is showing: the page
// switches views on the hashchange event that follows the click, and a task
// typed before then would go to the view it is leaving.
async function show(page, name) {
  await nav(page, name).click();
  await expect(nav(page, name)).toHaveAttribute('aria-current', 'page');
}

test.beforeEach(async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.errors = errors;
  await page.goto('/#/v/inbox');
  await page.waitForSelector('html.ready');
});
test.afterEach(async ({ page }) => {
  expect(page.errors).toEqual([]);
});

test('importing from Microsoft To Do', async ({ page }) => {
  await page.click('#btn-settings');
  await page.click('#ms-how summary');
  await expect(page.locator('#ms-snippet')).toHaveValue(/indexedDB\.databases\(\)/);

  await page.setInputFiles('#ms-file', asFile({ hello: 1 }));
  await expect(page.locator('#ms-result')).toContainText('not a Microsoft To Do export');
  await expect(page.locator('#ms-options')).toBeHidden();

  await page.setInputFiles('#ms-file', asFile(makeDump()));
  await expect(page.locator('#ms-summary')).toContainText('3 lists, 4 open tasks and 6 completed tasks');
  await expect(page.locator('#ms-options [name="history"]')).toHaveValue('90');
  await page.click('#ms-options [type="submit"]');
  await expect(page.locator('#ms-result')).toHaveText('Imported 2 lists, 7 tasks and 1 step. 3 older completed tasks were left behind. 1 repeating task was brought across.');
  await page.click('.dialog-close button');

  await expect(page.locator('#tasks .task-title')).toHaveText(['Call the plumber', 'Renew insurance', 'Water plants', 'Finished 1', 'Finished 2', 'Finished 3']);
  await expect(nav(page, 'My Day').locator('.nav-count')).toHaveText('1');
  await expect(nav(page, 'Important').locator('.nav-count')).toHaveText('1');
  await expect(nav(page, 'Planned').locator('.nav-count')).toHaveText('2', { message: 'the repeating task is due today' });
  await expect(page.locator('#user-lists .nav-name')).toHaveText(['Trip', 'Someday']);
  await row(page, 'Call the plumber').locator('.task-body').click();
  await expect(page.locator('#d-note')).toHaveValue('Ask about the boiler\nand the tap');
  await show(page, 'Trip');
  await expect(row(page, 'Pack').locator('.task-meta')).toContainText('0 of 1');

  // A local change survives importing again, with all history this time.
  await row(page, 'Pack').getByRole('checkbox').click();
  await page.click('#btn-settings');
  await page.setInputFiles('#ms-file', asFile(makeDump()));
  await page.selectOption('#ms-options [name="history"]', 'all');
  await page.click('#ms-options [type="submit"]');
  await expect(page.locator('#ms-result')).toContainText('Imported 3 tasks. 10 items already here were left as they are.');
  await page.click('.dialog-close button');
  await expect(row(page, 'Pack')).toHaveClass(/completed/);

  // The backup import points the right way if given this kind of file.
  await page.click('#btn-settings');
  await page.setInputFiles('#import-file', asFile(makeDump()));
  await expect(page.locator('#import-result')).toContainText('Use "Import from Microsoft To Do"');
});

test('a long history of completed tasks is shown a part at a time', async ({ page }) => {
  await page.click('#btn-settings');
  await page.setInputFiles('#ms-file', asFile(makeDump({ completed: 400 })));
  await page.selectOption('#ms-options [name="history"]', 'all');
  await page.click('#ms-options [type="submit"]');
  await expect(page.locator('#ms-result')).toContainText('Imported 2 lists, 404 tasks and 1 step.');
  await page.click('.dialog-close button');

  await expect(page.locator('.group-count')).toHaveText('400');
  await expect(page.locator('#tasks li.task.completed')).toHaveCount(50);
  await expect(page.locator('.group-more')).toHaveText('Show 100 more of 350 older completed tasks');
  await page.click('.group-more');
  await expect(page.locator('#tasks li.task.completed')).toHaveCount(150);
  await show(page, 'Trip');
  await show(page, 'Tasks');
  await expect(page.locator('#tasks li.task.completed')).toHaveCount(50);
});

test('groups come across, and a file with two accounts asks which to import', async ({ page }) => {
  const dump = makeDump();
  const list = (id, title, position, parent_group_id) => ({ id, remote_id: id, title, position, parent_group_id });
  dump.todo_other = {
    lists: [
      { id: 'inbox', remote_id: 'INBOX2', title: 'Tasks', position: 900, is_default_folder: true },
      list('LB', 'List B', 400, 'G1'), list('LA', 'List A', 300, 'G1'), list('LC', 'List C', 100),
    ],
    listGroups: [{ id: 'G1', local_id: 'G1', remote_id: 'RG1', title: 'Group X', position: 200, isCollapsed: false }],
    tasks: [{ id: 'T1', remote_id: 'T1', list_id: 'LA', title: 'In A', completed: false, position: 1, created_at: utc('2026-04-02T10:00:00.000'), last_modified_at: utc('2026-04-02T18:00:00.000') }],
    steps: [],
  };
  await page.click('#btn-settings');
  await page.setInputFiles('#ms-file', asFile(dump));
  const account = page.locator('#ms-options [name="account"]');
  await expect(account).toBeVisible();
  await expect(account).toHaveValue('todo_other', { message: 'the one changed last' });
  await expect(account.locator('option')).toHaveText([/^4 lists, 1 task, last changed .*Apr/, /^3 lists, 10 tasks, last changed .*Mar/]);
  await expect(page.locator('#ms-summary')).toContainText('This account has 4 lists, 1 open task and 0 completed tasks');
  await account.selectOption('todo_test');
  await expect(page.locator('#ms-summary')).toContainText('This account has 3 lists, 4 open tasks');
  await account.selectOption('todo_other');
  await page.click('#ms-options [type="submit"]');
  await expect(page.locator('#ms-result')).toHaveText('Imported 1 group, 3 lists and 1 task.');
  await expect(page.locator('#user-lists .nav-name')).toHaveText(['Group X', 'List B', 'List A', 'List C']);

  // A file with one account does not ask.
  await page.setInputFiles('#ms-file', asFile(makeDump()));
  await expect(page.locator('#ms-summary')).toContainText('This file has 3 lists');
  await expect(account).toBeHidden();
});
