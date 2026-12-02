import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, viewHref, taskHref, SUGGESTIONS_HREF } from '../js/routes.js';

test('routes parse', () => {
  assert.deepEqual(parseRoute(''), { viewId: null, taskId: null, suggestions: false });
  assert.deepEqual(parseRoute('#/'), { viewId: null, taskId: null, suggestions: false });
  assert.deepEqual(parseRoute('#/v/myday'), { viewId: 'myday', taskId: null, suggestions: false });
  assert.deepEqual(parseRoute('#/v/abc/t/123'), { viewId: 'abc', taskId: '123', suggestions: false });
  assert.deepEqual(parseRoute('#/v/abc/t'), { viewId: 'abc', taskId: null, suggestions: false });
  assert.deepEqual(parseRoute('#/search'), { viewId: 'search', taskId: null, suggestions: false });
  assert.deepEqual(parseRoute('#/search/t/9'), { viewId: 'search', taskId: '9', suggestions: false });
  assert.deepEqual(parseRoute(SUGGESTIONS_HREF), { viewId: 'myday', taskId: null, suggestions: true });
  assert.deepEqual(parseRoute('#/v/inbox/suggestions'), { viewId: 'inbox', taskId: null, suggestions: false });
  assert.deepEqual(parseRoute('#/nonsense/%E0%A4%A'), { viewId: null, taskId: null, suggestions: false });
});

test('links round-trip through the parser', () => {
  assert.equal(viewHref(null), '#/');
  for (const view of ['myday', 'inbox', 'search', '0b0e-id', 'odd/id with space']) {
    assert.deepEqual(parseRoute(viewHref(view)), { viewId: view, taskId: null, suggestions: false });
    assert.deepEqual(parseRoute(taskHref(view, 't-1')), { viewId: view, taskId: 't-1', suggestions: false });
  }
});
