import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScopeLog, groupSummary, requestCells, facts, storageRows, storageNotes, reportText, formatBytes, shortKey } from '../js/scopelog.js';

const VAULT = 'ab'.repeat(16);
const PHONE = '11111111-2222-4333-8444-555555555555';
const LAPTOP = '99999999-2222-4333-8444-555555555555';

// A log over a pretend storage, with a clock that moves 10 ms a request.
function setup(respond = () => new Response('12345', { status: 200 })) {
  const clock = { t: Date.UTC(2026, 11, 7, 9) };
  const seen = [];
  const log = createScopeLog({
    now: () => clock.t,
    fetch: async (url, init) => {
      seen.push([url, init]);
      clock.t += 10;
      return respond(url, init);
    },
  });
  return { log, clock, seen, fetch: log.fetchFor({ addressing: 'path' }) };
}
const nothing = { pulled: 0, pushed: 0, compacted: false, warnings: [], epoch: 1 };
const clock = (ms) => new Date(ms).toISOString().slice(11, 19);

test('requests are noted with what they were for, and passed on untouched', async () => {
  const { log, seen, fetch } = setup();
  const init = { method: 'PUT', headers: { authorization: 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/…, Signature=abcdef' }, body: new Uint8Array(300) };
  const result = await log.round('asked for', async () => {
    await fetch(`https://s3.test/bucket/todo/${VAULT}/${PHONE}/0000000003`, init);
    await fetch(`https://s3.test/bucket/?list-type=2&prefix=todo%2F${VAULT}%2F&delimiter=%2F`, { method: 'GET' });
    await fetch(`https://s3.test/bucket/?list-type=2&prefix=todo%2F&start-after=todo%2Fx`, { method: 'GET' });
    await fetch('https://s3.test/bucket/odd%20name/a%26b', { method: 'DELETE' });
    return { ...nothing, pushed: 2 };
  });
  assert.equal(result.pushed, 2);
  assert.equal(seen[0][1], init, 'the request itself is not changed');

  const [group] = log.groups();
  assert.deepEqual(group.requests.map((r) => [r.what, r.key, r.after, r.status, r.up, r.down, r.ms]), [
    ['PUT', `todo/${VAULT}/${PHONE}/0000000003`, null, 200, 300, 5, 10],
    ['LIST', `todo/${VAULT}/`, null, 200, 0, 5, 10],
    ['LIST', 'todo/', 'todo/x', 200, 0, 5, 10],
    ['DELETE', 'odd name/a&b', null, 200, 0, 5, 10],
  ]);
  assert.deepEqual([group.kind, group.trigger, group.count, group.up, group.down, group.ms], ['round', 'asked for', 4, 300, 20, 40]);
  assert.equal(groupSummary(group, clock), '09:00:00  Round (asked for): 2 changes sent; 4 requests, 300 bytes sent, 20 bytes received, 40 ms');
  assert.deepEqual(requestCells(group.requests[0], shortKey), ['PUT', 'todo/abababab…/11111111…/0000000003', '200', '300 bytes', '10 ms']);
  assert.deepEqual(requestCells(group.requests[2]), ['LIST', 'todo/* after todo/x', '200', '5 bytes', '10 ms']);
  assert.ok(!JSON.stringify(log.groups()).includes('AKIDEXAMPLE'), 'nothing of the signature is kept');

  // With the bucket in the host name, the whole path is the key.
  const virtual = log.fetchFor({ addressing: 'virtual' });
  await virtual('https://bucket.s3.test/todo/thing', { method: 'GET' });
  assert.deepEqual([log.groups()[0].kind, log.groups()[0].requests[0].key], ['other', 'todo/thing']);
  assert.equal(await (await fetch('https://s3.test/bucket/a', { method: 'GET' })).text(), '12345', 'nor what comes back');
});

test('failures are noted and still reach the caller', async () => {
  const { log, fetch } = setup(() => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(log.round('by itself', () => fetch('https://s3.test/bucket/a', { method: 'GET' })), TypeError);
  const [group] = log.groups();
  assert.equal(group.requests[0].error, 'TypeError: Failed to fetch');
  assert.equal(group.error, 'TypeError: Failed to fetch');
  assert.match(groupSummary(group, clock), /Round \(by itself\) failed: TypeError: Failed to fetch After 1 request/);

  const refused = setup(() => new Response('', { status: 403 }));
  await refused.log.round('by itself', async () => {
    await refused.fetch('https://s3.test/bucket/a', { method: 'GET' });
    throw Object.assign(new Error('Unknown access key'), { name: 'S3Error', status: 403, code: 'InvalidAccessKeyId' });
  }).catch(() => {});
  assert.equal(refused.log.groups()[0].error, 'S3Error 403 InvalidAccessKeyId: Unknown access key');
  assert.deepEqual(requestCells(refused.log.groups()[0].requests[0]).slice(2, 4), ['403', '0 bytes']);
});

test('rounds with nothing to do are kept as one, and what happens between them is not lost', async () => {
  const { log, fetch } = setup();
  const quiet = () => log.round('by itself', async () => {
    await fetch('https://s3.test/bucket/?list-type=2&prefix=a', { method: 'GET' });
    return nothing;
  });
  let changes = 0;
  const unsubscribe = log.subscribe(() => changes++);
  await quiet();
  const first = log.groups()[0];
  await quiet();
  await quiet();
  assert.equal(log.groups().length, 1);
  assert.equal(log.groups()[0], first, 'the group someone may be looking at is the one that stays');
  assert.deepEqual([first.repeats, first.count, first.requests.length, first.down, first.at - first.firstAt], [3, 3, 1, 15, 20]);
  assert.equal(groupSummary(first, clock), '09:00:00 to 09:00:00  3 rounds with nothing to do: 3 requests, 0 bytes sent, 15 bytes received');
  assert.equal(changes, 12, 'a word at the start and end of each round and each request');
  unsubscribe();

  await log.round('by itself', async () => ({ ...nothing, pulled: 1 }));
  await quiet();
  await fetch('https://s3.test/bucket/x', { method: 'GET' }); // outside a round
  await fetch('https://s3.test/bucket/y', { method: 'GET' });
  await quiet();
  await log.round('by itself', async () => ({ ...nothing, warnings: ['Gave up on an object'] }));
  assert.deepEqual(log.groups().map((g) => [g.kind, g.repeats ?? null, g.count]), [['round', 1, 0], ['round', 1, 1], ['other', null, 2], ['round', 1, 1], ['round', 1, 0], ['round', 3, 3]]);
  assert.match(groupSummary(log.groups()[0], clock), /warning: Gave up on an object/);
  assert.match(groupSummary(log.groups()[2], clock), /Outside a round: 2 requests/);
  assert.equal(changes, 12, 'no word after unsubscribing');
});

test('only so much is kept', async () => {
  const { log, fetch } = setup();
  await log.round('by itself', async () => {
    for (let i = 0; i < 320; i++) await fetch(`https://s3.test/bucket/k/${i}`, { method: 'DELETE' });
    return { ...nothing, compacted: true };
  });
  const [big] = log.groups();
  assert.deepEqual([big.count, big.requests.length, big.requests.at(-1).key], [320, 300, 'k/319']);
  for (let i = 0; i < 120; i++) await log.round('by itself', async () => ({ ...nothing, pushed: 1 }));
  assert.equal(log.groups().length, 100);
});

const info = {
  setUp: true, removed: false, epoch: 2, deviceId: LAPTOP, name: 'Laptop', oldCredentialsWork: false,
  where: 'https://s3.test/bucket/todo/', root: `todo/${'cd'.repeat(16)}/`, vault: `todo/${VAULT}/`,
  seq: 12, since: 14, compactAfter: 200, cursors: { [PHONE]: 5 }, retry: [], ignored: [], outbox: 1, complete: true, inventory: null,
};
const inventory = {
  devices: [
    { id: PHONE, objects: 3, bytes: 1500, first: 5, last: 7, lastModified: Date.UTC(2026, 11, 4, 8) },
    { id: LAPTOP, objects: 1, bytes: 2_400_000, first: 12, last: 12, lastModified: Date.UTC(2026, 11, 7, 8) },
    { id: 'aaaaaaaa-2222-4333-8444-555555555555', objects: 2, bytes: null, first: 1, last: 2, lastModified: null },
  ],
  other: { objects: 0, bytes: 0 },
  membership: { objects: 2, bytes: 900 },
  elsewhere: [{ folder: `todo/${'ef'.repeat(16)}/`, objects: 40, bytes: 80_000 }],
};

test('what the library reports, in words', () => {
  assert.deepEqual(facts({ setUp: false }), [['Sync', 'Not set up on this device.']]);
  const said = Object.fromEntries(facts(info, new Map([[PHONE, 'Phone']])));
  assert.equal(said['This device'], `“Laptop”, ${LAPTOP}`);
  assert.equal(said['Waiting to be sent'], '1 change');
  assert.equal(said['Merged from other devices'], 'Phone (11111111…): up to its object 5');
  assert.match(said['Next compaction'], /^After 186 more objects \(14 of 200 gone by\)/);
  assert.equal(said['Has everything in the storage'], 'Yes, as of the last round.');
  assert.equal(said['Could not be read, being tried again'], 'Nothing');
  assert.ok(!('Removed' in said) && !('Old storage key' in said));

  const troubled = Object.fromEntries(facts({ ...info, removed: true, oldCredentialsWork: true, complete: null, outbox: 0, cursors: {}, retry: [{ key: 'todo/x/1', since: 0, tries: 3 }], ignored: ['todo/x/2'] }));
  assert.ok(troubled.Removed && troubled['Old storage key']);
  assert.equal(troubled['Waiting to be sent'], 'Nothing');
  assert.equal(troubled['Merged from other devices'], 'Nothing yet');
  assert.equal(troubled['Could not be read, being tried again'], 'todo/x/1 (3 tries since 1970-01-01T00:00:00.000Z)');
  assert.equal(troubled['Could not be read, given up on'], 'todo/x/2');
  assert.match(troubled['Has everything in the storage'], /^Not known/);
});

test('what is in the storage, device by device', () => {
  const names = new Map([[PHONE, 'Phone'], [LAPTOP, 'Laptop'], ['bbbbbbbb-2222-4333-8444-555555555555', 'Tablet']]);
  const rows = storageRows(info, inventory, names);
  assert.deepEqual(rows.map((r) => [r.name, r.objects, r.merged]), [
    ['Laptop', 1, 'This device'],
    ['Phone', 3, 'Up to 5 of 7'],
    ['Tablet', 0, 'Nothing to merge'],
    [null, 2, 'Up to 0 of 2'],
  ]);
  assert.equal(storageRows({ ...info, cursors: { [PHONE]: 7 } }, inventory, names)[1].merged, 'All of it');
  assert.equal(storageRows({ ...info, cursors: { [PHONE]: 7 }, retry: [{ key: `todo/${VAULT}/${PHONE}/0000000006`, since: 0, tries: 1 }] }, inventory, names)[1].merged, 'All but 1 that cannot be read');
  assert.deepEqual(storageNotes(inventory).map((n) => n.slice(0, 60)), [
    'Tasks: 6 objects, size not known, encrypted.',
    'Records of which devices belong: 2 objects, 900 bytes.',
    `Beside them, todo/${'ef'.repeat(16)}/: 40 objects, 80.0 kB`.slice(0, 60),
  ]);
  assert.deepEqual([0, 1, 999, 1000, 2_400_000, null].map(formatBytes), ['0 bytes', '1 byte', '999 bytes', '1.0 kB', '2.4 MB', 'size not known']);
});

test('the whole of it as text', async () => {
  const { log, fetch } = setup();
  await log.round('at start', async () => {
    await fetch(`https://s3.test/bucket/todo/${VAULT}/${PHONE}/0000000005`, { method: 'GET' });
    return { ...nothing, pulled: 3 };
  });
  const at = Date.UTC(2026, 11, 7, 9, 30);
  const text = reportText({ at, status: 'Synced just now.', info, inventory, lookedAt: at, names: new Map([[PHONE, 'Phone']]), groups: log.groups() });
  for (const line of [
    'todo-alternative sync scope, 2026-12-07T09:30:00.000Z (times are UTC)',
    'Status: Synced just now.',
    '  Storage: https://s3.test/bucket/todo/',
    'In the storage, as listed at 2026-12-07T09:30:00.000Z',
    `  Phone, ${PHONE}: 3 objects, 1.5 kB, numbered 5 to 7, last written 2026-12-04T08:00:00.000Z. Merged here: Up to 5 of 7.`,
    '  09:00:00  Round (at start): 3 changes received; 1 request, 0 bytes sent, 5 bytes received, 10 ms',
    `    GET  todo/${VAULT}/${PHONE}/0000000005  200  5 bytes  10 ms`,
  ]) assert.ok(text.split('\n').includes(line), `${line}\n--- not in ---\n${text}`);

  const bare = reportText({ at, status: '', info: null, inventory: null, lookedAt: null, names: new Map(), groups: [] });
  assert.ok(bare.includes('Status: not syncing') && bare.includes('  Sync: Not set up on this device.') && bare.includes('  Nothing yet.') && !bare.includes('In the storage'));
});
