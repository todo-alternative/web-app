// Dates and times as text.

import { toJsDate, addDays } from '@todo-alternative/store';

const dayMonth = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const dayMonthYear = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

// 'Today', 'Tomorrow', 'Yesterday', or e.g. 'Thu, Dec 3'.
export function formatDate(date, today) {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  if (date === addDays(today, -1)) return 'Yesterday';
  return (date.slice(0, 4) === today.slice(0, 4) ? dayMonth : dayMonthYear).format(toJsDate(date));
}

// e.g. 'Thursday, November 19'
export function formatLongDate(date) {
  return longDay.format(toJsDate(date));
}

// How long ago an instant was: 'just now', '8 hours ago', 'yesterday', or a date.
export function formatAgo(ms, now) {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 24 * 60) return relative.format(-Math.floor(minutes / 60), 'hour');
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return relative.format(-days, 'day');
  const d = new Date(ms);
  return `on ${(d.getFullYear() === new Date(now).getFullYear() ? dayMonth : dayMonthYear).format(d)}`;
}
