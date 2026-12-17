// The app has no build step, so two things a bundler would normally guarantee
// are checked here instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { differences } from '../tools/vendor.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('the service worker caches exactly the files the app is made of', async () => {
  const sw = await readFile(`${root}sw.js`, 'utf8');
  const listed = JSON.parse(sw.match(/const ASSETS = (\[[^\]]*\])/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  const onDisk = ['./', 'manifest.webmanifest'];
  for (const dir of ['css', 'js', 'vendor']) {
    for (const entry of await readdir(root + dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) onDisk.push(`${entry.parentPath.slice(root.length)}/${entry.name}`.replaceAll('\\', '/'));
    }
  }
  // Icons: the ones the page and the manifest refer to.
  const manifest = JSON.parse(await readFile(`${root}manifest.webmanifest`, 'utf8'));
  const html = await readFile(`${root}index.html`, 'utf8');
  for (const icon of manifest.icons) onDisk.push(icon.src);
  for (const [, href] of html.matchAll(/href="(favicon\.ico|icons\/[^"]+)"/g)) onDisk.push(href);
  assert.deepEqual([...listed].sort(), [...new Set(onDisk)].sort());
});

test('every listed asset exists', async () => {
  const sw = await readFile(`${root}sw.js`, 'utf8');
  for (const [, path] of sw.matchAll(/^\s+'([^']+)',$/gm)) {
    if (path !== './') await readFile(root + path);
  }
});

test('the vendored libraries match their repositories', async (t) => {
  const diff = await differences();
  if (diff === null) return t.skip('the library repositories are not checked out next to this one');
  assert.deepEqual(diff, [], 'run: npm run vendor');
});

test('the container image includes every file the app is made of and its license, and nothing else', async () => {
  const sw = await readFile(`${root}sw.js`, 'utf8');
  const allowed = (await readFile(`${root}.dockerignore`, 'utf8')).split('\n').filter((l) => l.startsWith('!')).map((l) => l.slice(1).replace(/\/$/, ''));
  const needed = new Set(['index.html', 'sw.js', 'LICENSE.txt']);
  for (const [, path] of sw.matchAll(/^\s+'([^']+)',$/gm)) if (path !== './') needed.add(path.split('/')[0]);
  assert.deepEqual([...allowed].sort(), [...needed].sort());
  assert.ok((await readFile(`${root}.dockerignore`, 'utf8')).split('\n').includes('*'), 'everything else is excluded');
});
