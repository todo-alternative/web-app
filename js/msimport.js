// The "Import from Microsoft To Do" part of the Your data dialog.

import { importMsTodo, summarizeMsTodoDump, addDays, MSTODO_DUMP_SNIPPET } from '@todo-alternative/store';
import { $, setText } from './dom.js';
import { formatDate } from './format.js';

const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
// 'a', 'a and b', 'a, b and c'
const series = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// What an import did, in words.
export function describeImport(r) {
  const added = r.lists.added + r.tasks.added + r.steps.added;
  const existing = r.lists.existing + r.tasks.existing + r.steps.existing;
  const parts = [];
  if (!added) {
    parts.push(existing ? 'Nothing new: everything in that file is already here.' : 'There was nothing in that file to import.');
  } else {
    const what = [count(r.tasks.added, 'task')];
    if (r.lists.added) what.unshift(count(r.lists.added, 'list'));
    if (r.steps.added) what.push(count(r.steps.added, 'step'));
    parts.push(`Imported ${series(what)}.`);
    if (existing) parts.push(`${count(existing, 'item')} already here ${existing === 1 ? 'was' : 'were'} left as ${existing === 1 ? 'it is' : 'they are'}.`);
  }
  if (r.skippedOldCompleted) parts.push(`${count(r.skippedOldCompleted, 'older completed task')} ${r.skippedOldCompleted === 1 ? 'was' : 'were'} left behind.`);
  const later = [];
  if (r.keptForLater.repeating) later.push(count(r.keptForLater.repeating, 'repeating task'));
  if (r.keptForLater.reminders) later.push(count(r.keptForLater.reminders, 'reminder'));
  if (later.length) {
    const several = r.keptForLater.repeating + r.keptForLater.reminders > 1;
    parts.push(`${series(later)} came across as ${several ? 'ordinary tasks' : 'an ordinary task'}: repeating and reminders are not supported yet, but ${several ? 'their' : 'its'} settings have been kept for when they are.`);
  }
  if (added && r.notImported.attachments) parts.push(`${count(r.notImported.attachments, 'file attachment')} ${r.notImported.attachments === 1 ? 'was' : 'were'} not imported.`);
  return parts.join(' ');
}

export function createMsImportUi({ store }) {
  const options = $('ms-options');
  const result = $('ms-result');
  let dump = null;

  const reset = () => {
    dump = null;
    options.hidden = true;
    options.reset();
  };

  $('ms-snippet').value = MSTODO_DUMP_SNIPPET;
  $('btn-ms-copy').addEventListener('click', async () => {
    $('ms-snippet').select();
    try {
      await navigator.clipboard.writeText(MSTODO_DUMP_SNIPPET);
      setText($('btn-ms-copy'), 'Copied');
      setTimeout(() => setText($('btn-ms-copy'), 'Copy'), 2000);
    } catch { /* no clipboard access: the text is selected for copying by hand */ }
  });

  $('btn-ms-choose').addEventListener('click', () => $('ms-file').click());
  $('ms-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    reset();
    setText(result, '');
    try {
      const data = JSON.parse(await file.text());
      const s = summarizeMsTodoDump(data);
      dump = data;
      const today = store.today();
      const span = s.completed && s.oldestCompleted ? `, going back to ${formatDate(s.oldestCompleted, today)}` : '';
      setText($('ms-summary'), `This file has ${count(s.lists, 'list')}, ${count(s.open, 'open task')} and ${count(s.completed, 'completed task')}${span}. Open tasks are always imported.`);
      options.hidden = false;
    } catch (err) {
      setText(result, err instanceof SyntaxError ? 'Could not read that file: it is not a Microsoft To Do export file.' : `Could not read that file: ${err.message}`);
    }
  });

  options.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!dump) return;
    const history = new FormData(options).get('history');
    const today = store.today();
    // 'none': nothing completed before tomorrow, which is everything.
    const completedSince = history === 'all' ? null : addDays(today, history === 'none' ? 1 : -Number(history));
    const button = options.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      setText(result, describeImport(await importMsTodo(store, dump, { completedSince })));
      reset();
    } catch (err) {
      setText(result, `Could not import: ${err.message}`);
    } finally {
      button.disabled = false;
    }
  });
  options.querySelector('[data-cancel]').addEventListener('click', reset);

  return {
    // The dialog is being opened.
    opened() {
      reset();
      setText(result, '');
    },
  };
}
