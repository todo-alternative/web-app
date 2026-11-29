import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, viewHref, taskHref } from '../js/routes.js';

test('routes parse', () => {
  assert.deepEqual(parseRoute(''), { viewId: null, taskId: null });
  assert.deepEqual(parseRoute('#/'), { viewId: null, taskId: null });
  assert.deepEqual(parseRoute('#/v/myday'), { viewId: 'myday', taskId: null });
  assert.deepEqual(parseRoute('#/v/abc/t/123'), { viewId: 'abc', taskId: '123' });
  assert.deepEqual(parseRoute('#/v/abc/t'), { viewId: 'abc', taskId: null });
  assert.deepEqual(parseRoute('#/search'), { viewId: 'search', taskId: null });
  assert.deepEqual(parseRoute('#/search/t/9'), { viewId: 'search', taskId: '9' });
  assert.deepEqual(parseRoute('#/nonsense/%E0%A4%A'), { viewId: null, taskId: null });
});

test('links round-trip through the parser', () => {
  assert.equal(viewHref(null), '#/');
  for (const view of ['myday', 'inbox', 'search', '0b0e-id', 'odd/id with space']) {
    assert.deepEqual(parseRoute(viewHref(view)), { viewId: view, taskId: null });
    assert.deepEqual(parseRoute(taskHref(view, 't-1')), { viewId: view, taskId: 't-1' });
  }
});
