// Sync between devices: holds the configuration, runs the sync engine, and
// drives the "Sync between devices" part of the Your data dialog.

import { createSync, AutoSync, S3Error, normalizeConfig, encodeSetupCode, decodeSetupCode, generateSecret } from '@todo-alternative/sync-s3';
import { $, setText } from './dom.js';
import { formatAgo } from './format.js';

const CONFIG_KEY = 'sync.config'; // kept with the task data, in the store's storage
const LOCK = 'todo-alternative-sync';
const CHANNEL = 'todo-alternative-sync';

// What went wrong, in words for the person setting it up.
export function describeError(err) {
  if (err instanceof S3Error) {
    if (err.code === 'NoSuchBucket') return 'There is no bucket with that name at that address.';
    if (err.status === 403 || err.status === 401) return 'The storage refused the access key or secret key, or they do not allow access to this bucket.';
    return `The storage reported a problem: ${err.message}`;
  }
  if (err instanceof TypeError) {
    return 'Could not reach the storage. Check the address and your connection, and that the bucket accepts requests from this site (its CORS settings).';
  }
  return err.message;
}

export async function createSyncUi({ store }) {
  const { replica } = store;
  // Only one tab syncs at a time; they share storage, and so sequence numbers.
  const lock = navigator.locks ? (fn) => navigator.locks.request(LOCK, fn) : (fn) => fn();
  const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel(CHANNEL) : null;

  let config = null;
  let auto = null;

  const off = $('sync-off');
  const on = $('sync-on');
  const setupForm = $('sync-setup');
  const joinForm = $('sync-join');
  const codeBox = $('sync-code-box');

  function renderStatus() {
    $('btn-settings').classList.toggle('attention', auto?.status.state === 'error');
    if (!auto) return;
    const { state, lastSyncedAt, error, warnings } = auto.status;
    const parts = [];
    if (state === 'syncing') parts.push('Syncing…');
    else if (state === 'error') parts.push(`Could not sync. ${describeError(error)} It will try again by itself.`);
    else if (lastSyncedAt) parts.push(`Synced ${formatAgo(lastSyncedAt, Date.now())}.`);
    if (state !== 'error') parts.push(...warnings);
    setText($('sync-status'), parts.join(' '));
    $('sync-status').classList.toggle('error', state === 'error');
  }

  function show(panel) {
    for (const el of [off, on, setupForm, joinForm]) el.hidden = el !== panel;
    codeBox.hidden = true;
    for (const el of document.querySelectorAll('#settings .error')) if (el.id !== 'sync-status') setText(el, '');
    if (panel === on) {
      const url = new URL(config.endpoint);
      setText($('sync-where'), `Storage: ${url.host}, bucket ${config.bucket}${config.prefix ? `, folder ${config.prefix}` : ''}. Encrypted on this device.`);
      renderStatus();
    }
  }

  function stop() {
    auto?.stop();
    auto = null;
    renderStatus();
  }

  async function start(newConfig, engine = null) {
    stop();
    config = newConfig;
    engine ??= await createSync({ replica, config });
    auto = new AutoSync({ engine, replica, lock, onStatus: renderStatus });
    auto.start();
  }

  // Try a configuration; keep it only if a first sync works.
  async function connect(candidate) {
    const normalized = normalizeConfig(candidate);
    const engine = await createSync({ replica, config: normalized });
    await lock(() => engine.sync());
    await replica.setMeta(CONFIG_KEY, normalized);
    await start(normalized, engine);
    channel?.postMessage('changed');
  }

  async function disconnect() {
    stop();
    config = null;
    await replica.setMeta(CONFIG_KEY, null);
    channel?.postMessage('changed');
  }

  // Start from what is stored (at load, and when another tab changes it).
  async function load() {
    const stored = await replica.getMeta(CONFIG_KEY);
    if (JSON.stringify(stored ?? null) === JSON.stringify(config)) return;
    if (!stored) {
      stop();
      config = null;
    } else {
      try {
        await start(normalizeConfig(stored));
      } catch (err) {
        console.error('Sync configuration could not be used:', err);
      }
    }
    if (!off.hidden || !on.hidden) show(config ? on : off);
  }

  function submit(form, read) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const button = form.querySelector('[type="submit"]');
      const error = form.querySelector('.error');
      setText(error, '');
      button.disabled = true;
      try {
        await connect(read(new FormData(form)));
        form.reset();
        show(on);
      } catch (err) {
        setText(error, describeError(err));
      } finally {
        button.disabled = false;
      }
    });
    form.querySelector('[data-cancel]').addEventListener('click', () => show(off));
  }

  submit(setupForm, (data) => ({
    endpoint: data.get('endpoint'),
    region: data.get('region'),
    bucket: data.get('bucket'),
    prefix: data.get('prefix'),
    accessKeyId: data.get('accessKeyId'),
    secretAccessKey: data.get('secretAccessKey'),
    addressing: data.get('virtual') ? 'virtual' : 'path',
    secret: generateSecret(),
  }));
  submit(joinForm, (data) => decodeSetupCode(data.get('code')));

  $('btn-sync-setup').addEventListener('click', () => show(setupForm));
  $('btn-sync-join').addEventListener('click', () => show(joinForm));
  $('btn-sync-now').addEventListener('click', () => auto?.trigger());
  $('btn-sync-code').addEventListener('click', () => {
    $('sync-code').value = encodeSetupCode(config);
    codeBox.hidden = !codeBox.hidden;
  });
  $('btn-sync-copy').addEventListener('click', async () => {
    $('sync-code').select();
    try {
      await navigator.clipboard.writeText($('sync-code').value);
      setText($('btn-sync-copy'), 'Copied');
      setTimeout(() => setText($('btn-sync-copy'), 'Copy'), 2000);
    } catch { /* no clipboard access: the text is selected for copying by hand */ }
  });
  $('btn-sync-stop').addEventListener('click', async () => {
    if (!confirm('Stop syncing on this device? Your tasks stay here, and what is in the storage stays there. Make sure you have the setup code somewhere if you may want to join again.')) return;
    await disconnect();
    show(off);
  });

  // Catch up promptly when the device comes back online or the app back into view.
  addEventListener('online', () => auto?.trigger());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && auto && Date.now() - (auto.status.lastSyncedAt ?? 0) > 15_000) auto.trigger();
  });
  if (channel) channel.onmessage = () => load();

  await load();

  return {
    // The dialog is being opened.
    opened: () => show(config ? on : off),
    get status() { return auto?.status ?? null; },
    get enabled() { return !!auto; },
    syncNow: () => auto?.trigger(),
  };
}
