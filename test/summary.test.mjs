import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryNotice, summaryDue, chooseSummary, toTimeInput, fromTimeInput, TITLES_SHOWN } from '../js/summary.js';

const today = '2026-12-09';
const task = (title, dueDate = today, completed = false) => ({ title, dueDate, completed });

test('the summary lists the open tasks due today, and no others', () => {
  const notice = summaryNotice([task('Overdue', '2026-12-08'), task('Pay rent'), task('Call the bank'), task('Done', today, true), task('Later', '2026-12-10')], today);
  assert.deepEqual(notice, { title: '2 tasks due today', body: 'Pay rent\nCall the bank' });
  assert.equal(summaryNotice([task('Pay rent')], today).title, '1 task due today');
});

test('a day with nothing due has no summary', () => {
  assert.equal(summaryNotice([], today), null);
  assert.equal(summaryNotice([task('Later', '2026-12-10')], today), null);
});

test('a long list is cut', () => {
  const lines = summaryNotice(Array.from({ length: 11 }, (_, i) => task(`t${i}`)), today).body.split('\n');
  assert.equal(lines.length, TITLES_SHOWN + 1);
  assert.equal(lines.at(-1), 'and 3 more');
});

test('it is due once a day, from its time on', () => {
  const setting = { on: true, time: 540, doneFor: '2026-12-08' };
  assert.equal(summaryDue(setting, today, 539), false);
  assert.equal(summaryDue(setting, today, 540), true);
  assert.equal(summaryDue(setting, today, 1200), true); // the app was closed at 9:00
  assert.equal(summaryDue({ ...setting, doneFor: today }, today, 1200), false);
  assert.equal(summaryDue({ ...setting, on: false }, today, 1200), false);
});

test('a time that has passed when it is chosen starts tomorrow', () => {
  const past = chooseSummary(true, 540, today, 600);
  assert.equal(summaryDue(past, today, 601), false);
  assert.equal(summaryDue(past, '2026-12-10', 540), true);
  // Moved to later the same day: that is another summary.
  const later = chooseSummary(true, 660, today, 600);
  assert.equal(summaryDue(later, today, 660), true);
});

test('times of day round-trip through the time field', () => {
  for (const time of [0, 450, 540, 1439]) assert.equal(fromTimeInput(toTimeInput(time)), time);
  assert.equal(toTimeInput(450), '07:30');
  assert.equal(fromTimeInput(''), null);
});
