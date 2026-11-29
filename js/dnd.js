// Shared pieces of drag and drop: tasks can be dragged to reorder them or onto
// a list in the sidebar, and lists can be dragged to reorder them.

export const TASK_TYPE = 'application/x-todo-alternative-task';
export const LIST_TYPE = 'application/x-todo-alternative-list';

export const hasType = (e, type) => e.dataTransfer?.types.includes(type);

// Whether the pointer is over the top or the bottom half of an element.
export function dropSide(e, el) {
  const rect = el.getBoundingClientRect();
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}

const MARKS = ['drop-before', 'drop-after', 'drop-into'];

export function clearDropMarks(root) {
  for (const el of root.querySelectorAll('.drop-before, .drop-after, .drop-into')) el.classList.remove(...MARKS);
}

export function markDrop(root, el, mark) {
  if (el.classList.contains(mark)) return;
  clearDropMarks(root);
  el.classList.add(mark);
}
