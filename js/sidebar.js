// The list of views: built-in ones on top, the user's lists below.

import { h, syncList, setText } from './dom.js';
import { icon } from './icons.js';
import { BUILT_IN } from './views.js';
import { viewHref } from './routes.js';
import { TASK_TYPE, LIST_TYPE, hasType, dropSide, clearDropMarks, markDrop } from './dnd.js';

export function createSidebar({ store, smartEl, userEl }) {
  const root = smartEl.closest('nav');

  function create(view) {
    const link = h('a', { class: 'nav-item', draggable: 'false' },
      icon(view.icon), h('span', { class: 'nav-name' }), h('span', { class: 'nav-count' }));
    return h('li', { draggable: view.custom ? 'true' : null }, link);
  }

  function render(el, views, state, counts) {
    syncList(el, views, {
      key: (v) => v.id,
      create,
      update(li, view) {
        const link = li.firstChild;
        const count = counts[view.id] || 0;
        li.dataset.id = view.id;
        link.setAttribute('href', viewHref(view.id));
        if (view.id === state.viewId) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
        setText(link.children[1], view.name);
        setText(link.children[2], count ? String(count) : '');
        link.children[2].setAttribute('aria-label', count ? `${count} open` : '');
      },
    });
  }

  // Dropping a task on a view puts it in that list, or gives it what the view
  // is about (in My Day, starred, due today).
  function dropTask(taskId, viewId) {
    const task = store.getTask(taskId);
    if (!task) return;
    if (viewId === 'myday') store.setMyDay(taskId, true);
    else if (viewId === 'important') store.setImportant(taskId, true);
    else if (viewId === 'planned') { if (!task.dueDate) store.updateTask(taskId, { dueDate: store.today() }); }
    else if (store.hasList(viewId)) store.updateTask(taskId, { listId: viewId });
  }

  for (const el of [smartEl, userEl]) {
    el.addEventListener('dragover', (e) => {
      const li = e.target.closest('li[data-id]');
      if (!li) return;
      if (hasType(e, TASK_TYPE)) {
        e.preventDefault();
        markDrop(root, li, 'drop-into');
      } else if (hasType(e, LIST_TYPE) && el === userEl) {
        e.preventDefault();
        markDrop(root, li, `drop-${dropSide(e, li)}`);
      }
    });
    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget)) clearDropMarks(root);
    });
    el.addEventListener('drop', (e) => {
      const li = e.target.closest('li[data-id]');
      clearDropMarks(root);
      if (!li) return;
      e.preventDefault();
      if (hasType(e, TASK_TYPE)) {
        dropTask(e.dataTransfer.getData(TASK_TYPE), li.dataset.id);
      } else if (hasType(e, LIST_TYPE)) {
        const before = dropSide(e, li) === 'before' ? li.dataset.id : li.nextElementSibling?.dataset.id ?? null;
        store.moveList(e.dataTransfer.getData(LIST_TYPE), { before });
      }
    });
  }
  userEl.addEventListener('dragstart', (e) => {
    const li = e.target.closest?.('li[data-id]');
    if (!li) return;
    e.dataTransfer.setData(LIST_TYPE, li.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
  });
  root.addEventListener('dragend', () => clearDropMarks(root));

  return {
    update(state) {
      const counts = store.counts();
      render(smartEl, BUILT_IN, state, counts);
      render(userEl, store.lists().map((l) => ({ id: l.id, name: l.name, icon: 'list', custom: true })), state, counts);
    },
  };
}

