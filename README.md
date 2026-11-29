# todo-alternative web app

A personal task manager in the style of Microsoft To Do, as a web app that
keeps your tasks in your own browser. Part of
[todo-alternative](../overview); start with the notes there for how the system
fits together.

It is a static site: plain HTML, CSS and ES modules, with no build step.

## Running

```sh
npm start            # tiny Node static server (tools/serve.mjs), nothing to install
# open http://localhost:8000
```

Any static file server works. To deploy, copy `index.html`,
`manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/` and `vendor/` to a
static host. It must be served over https for offline use and installing to
work.

To try it from a phone on the same network: `HOST=0.0.0.0 npm start`. Over
plain http the app works, but the browser will not let it work offline or be
installed.

## What it does

- The built-in views My Day, Important, Planned and Tasks, plus your own lists.
- Tasks with steps, a due date, a note and a star. Completed tasks collect
  under a collapsible heading.
- Search across titles, notes and steps.
- Drag tasks to reorder them, or onto a list to move them; drag lists to
  reorder them.
- On a phone: lists, a list's tasks and a task are separate screens, and the
  back button moves between them. On a wide screen they sit side by side.
- Works offline and can be installed (Add to Home Screen, or the install button
  in a desktop browser).
- **Your data** (the ⋮ button): export a backup file, or import one. Importing
  merges with what is already there.

Tasks are stored in the browser's IndexedDB for the address the app is served
from. They do not leave the device. Until sync exists, an exported backup is
the only copy elsewhere, and a different browser, device or address starts
empty.

Not yet: reminders, recurring tasks, list groups, attachments, sync.

## Layout

| | |
| --- | --- |
| `index.html` | All the static markup, and the import map |
| `js/main.js` | Start-up, navigation, and wiring the parts together |
| `js/sidebar.js`, `js/tasklist.js`, `js/detail.js` | The three regions of the page |
| `js/routes.js` | The address-bar format (`#/v/<view>/t/<task>`) |
| `js/dom.js` | The few DOM helpers everything uses |
| `sw.js` | Service worker: offline cache |
| `vendor/store-js/` | A copy of the [store-js](../store-js) library. Do not edit; see below |
| `tools/` | Development server, vendoring and icon scripts |

## The store-js copy

The data layer lives in its own repository so other apps can use it. Because
this app has no build step, it keeps a copy:

```sh
npm run vendor       # copy ../store-js/src into vendor/store-js
```

Run that after changing `store-js`. `npm test` fails if the copy is out of
date.

## Tests

```sh
npm test             # unit tests and consistency checks; nothing to install

npm install
npx playwright install chromium   # once
npm run test:e2e     # drives the real page in headless Chromium
```

Playwright starts the server itself, on port 8124.

## Things to know when changing it

- **Adding, renaming or removing a file** the app loads: update the `ASSETS`
  list in `sw.js` (a test checks it), and change the `CACHE` name there if
  something was removed or renamed.
- **The service worker is not registered on localhost**, so that you are never
  looking at cached files while developing. Add `?sw` to the address to turn it
  on there.
- Once deployed, the service worker serves the cached app and updates it in the
  background, so a new version appears the second time the app is opened.
- After changing `icons/*.svg`, run `node tools/make-icons.mjs` to regenerate
  the PNGs.
