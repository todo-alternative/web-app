# todo-alternative web app

A personal task manager in the style of Microsoft To Do, as a web app that
keeps your tasks in your own browser. Part of
[todo-alternative](../overview); start with the notes there for how the system
fits together.

It is a static site: plain HTML, CSS and ES modules, with no build step.

![The app in a wide window: the lists, My Day, and the details of a task](screenshots/task.png)

## Hosted App

This todo-alternative web app is hosted free of charge at this url: [https://app.todo-alternative.com/](https://app.todo-alternative.com/)

## Running Locally

```sh
npm start            # tiny Node static server (tools/serve.mjs), nothing to install
# open http://localhost:8000
```

Any static file server works. To deploy, copy `index.html`,
`manifest.webmanifest`, `favicon.ico`, `LICENSE.txt`, `sw.js`, `css/`, `js/`, `icons/` and
`vendor/` to a static host. It must be served over https for offline use and installing to
work.

Or deploy it as a container with [stack](https://github.com/bozemanpass/stack).
The stack in `stack/` serves those same files with nginx via the `static-content`
wrapper; `.dockerignore` limits the image to them:

```sh
stack build containers --stack ./stack
stack init --stack ./stack --output todo-alternative-spec.yml --deploy-to compose --map-ports-to-host any-same
stack deploy --spec-file todo-alternative-spec.yml --deployment-dir ./todo-alternative-deployment
stack manage --dir ./todo-alternative-deployment start   # serves on port 80
```

Each push to `main` also publishes the image to GHCR
(`.github/workflows/publish-images.yml`), so a deploy host running
`stack prepare` pulls it rather than building.

The container holds no data: tasks live in each user's browser, and sync goes
from the browser straight to the user's bucket. Put it behind https (see
above), and note that the address it is served from is the one to allow in a
bucket's CORS settings. The Windows app runs this same code under its own
origin, `https://app.todoalternative.com`, which the bucket must allow too.

To try it from a phone on the same network: `HOST=0.0.0.0 npm start`. Over
plain http the app works, but the browser will not let it work offline or be
installed.

## What it does

- The built-in views My Day, Important, Planned and Tasks, plus your own lists.
- Groups of lists: make one with the button beside New list, then drag lists
  into it or choose it at the top of a list. Click a group to collapse it (on
  this device only). Deleting a group keeps its lists.
- Suggestions for My Day (the bulb button, or the Suggestions button when My
  Day is empty): what was left over from yesterday, tasks that are overdue or
  have a due date coming up, and tasks added in the last week.
- Tasks with steps, a due date, a note and a star. Completed tasks collect
  under a collapsible heading.
- Search across titles, notes and steps.
- Drag tasks to reorder them, or onto a list to move them; drag lists to
  reorder them. My Day is arranged the same way, and keeps an order of its
  own: arranging it does not change the lists the tasks are in. On a touch
  screen, hold a task or a list for a moment, then drag it; the list scrolls
  when the row is held near its edge.
- On a phone: lists, a list's tasks and a task are separate screens, and the
  back button moves between them. On a wide screen they sit side by side.
- Works offline and can be installed (Add to Home Screen, or the install button
  in a desktop browser).
- **Sync between devices** (the ⋮ button): through an S3-compatible bucket you
  supply, encrypted on the device. See below.
- **Import from Microsoft To Do** (also under ⋮): see below.
- **Backup** (also under ⋮): export a backup file, or import one. Importing
  merges with what is already there.

Tasks are stored in the browser's IndexedDB for the address the app is served
from. Unless sync is set up they do not leave the device, an exported backup
is the only copy elsewhere, and a different browser, device or address starts
empty.

- **Reminders** ("Remind me", in a task's details): a time to be reminded of
  the task, shown in its row until it passes. The web app sets and shows
  reminders but **does not notify**: browser notifications are unreliable
  once the tab is closed and are widely blocked, so that is left to the phone
  apps, and the details panel says so
  ([decision 21](../overview/docs/decisions.md)). The
  [Windows app](../windows-app), which shows this web app in a window of its
  own, notifies as well, through `js/shell.js`.

- **Daily summary of tasks due** (under ⋮, Notifications): once a day, at a
  time you choose, a notification listing the tasks due that day, and nothing
  on days with none. Off unless turned on, and a setting of this browser only.
  There is no server to wake a closed page, so it comes **only while the app
  is open** in some tab or window; if it was closed at that time, the summary
  comes when it is next opened that day. It needs https (or localhost), and on
  an iPhone or iPad the app must be on the Home Screen. The Windows app does
  not offer it: its shell refuses the page notifications
  ([decision 29](../overview/docs/decisions.md)).

- **Repeating tasks** ("Repeat", in a task's details): Daily, Weekdays,
  Weekly, Monthly, Yearly, or Custom (every so many days, weeks on chosen
  days, months or years). A repeating task is due somewhere: setting a rule
  on a task with no due date makes it due today, and removing the due date
  stops it repeating. Completing it creates the next one, with the same
  title, note, importance and steps (not done), due on the rule's next date;
  the details say when that will be, and a repeating task's row shows a mark
  beside its due date ([decision 24](../overview/docs/decisions.md)).

Not yet: attachments.

## Sync

Under ⋮, **Set up sync** asks for the storage URL, bucket and credentials
and a name for the device, and then shows a **recovery kit**: a line of text
to save somewhere off the device. It is shown once and not kept. **Add
another device** shows a setup code, good for one device; on the other device
choose **I have a setup code** and paste it. The same code is shown as a QR
code, which the Android app can scan instead (**Scan QR code**).

The form links to our [help with setting up storage](https://todo-alternative.com/storage-setup.html),
in a self-hosted copy too. Nothing is fetched from there unless the link is
followed.

**Devices** lists the devices that sync. To remove one that is lost or
stolen, choose **Remove a device** there and paste the recovery kit. The
removed device gets nothing more, and is told so when it next tries to sync.
It may still hold the storage's access key, so the app then asks for a new
one (**Change storage key**), which the other devices pick up by themselves,
and reminds you to delete the old key at the provider until it sees that it
no longer works. After a key change, **Update my recovery kit** exchanges the
saved kit for one holding the new key.

If every device is lost, **I have a recovery kit** on a new device gets back
in, and chooses which of the old devices keep syncing. A device that was
removed, or was away while the key changed, is added again with a setup code.

Sync set up with a version from before December 2026 (one secret shared by
all devices) cannot be carried over: the app says so, and sync is set up
again. The tasks on each device are untouched.

[Removing a device](../overview/docs/device-revocation.md) explains how this
works and what it can and cannot promise.

For those who want to see how sync is getting on, **Sync scope** (a small
link under the sync buttons) shows what the device has on record, what is in
the storage device by device, and every request sync has made since the tab
was opened. It only looks, and can be copied as text.
[Sync and encryption](../overview/docs/sync.md) says what is in it.

The bucket must allow cross-origin requests from the address the app is served
from. The [sync-s3-js README](../sync-s3-js/README.md) has the CORS settings,
and [sync and encryption](../overview/docs/sync.md) explains how it works and
what the storage can see.

To try it locally without a real bucket, run the stand-in server from the
sync-s3-js repository (`npm run fake-s3`, port 9000) and use
`http://localhost:9000` as the URL, with any bucket name and
credentials. Two browser profiles (or a normal and a private window) act as
two devices.

## Importing from Microsoft To Do

Under ⋮, **Import from Microsoft To Do** takes a file made from the To Do web
app. The dialog has the steps and the text to paste: sign in at
to-do.office.com on a computer, open the browser's developer console, paste a
short script, and it downloads `microsoft-todo-export.json`. The script reads
the copy of your tasks that the To Do page keeps in the browser; it sends
nothing anywhere.

Lists and their groups, tasks, notes, steps, importance, due dates, My Day and the order of
everything come across. You choose how much completed history to bring.
A reminder at a time still to come becomes the task's reminder. The repeat
rules To Do lets you make come across and work here; others are kept with the
task, which comes across as an ordinary one. File attachments are not
imported. Importing again later adds what is new and
never changes what is already here (so lists imported before groups came across
stay in none). If the browser has been used with more than one To Do account,
the file may have them all, and the dialog asks which to import.

Why this route, and how the format was worked out, is in the overview
repository's [decisions](../overview/docs/decisions.md).

## Layout

| | |
| --- | --- |
| `index.html` | All the static markup, and the import map |
| `js/main.js` | Start-up, navigation, and wiring the parts together |
| `js/sidebar.js`, `js/tasklist.js`, `js/detail.js` | The three regions of the page |
| `js/sync.js` | Sync: its configuration, running it, and its part of the Your data dialog (set-up, the recovery kit, devices, removal, changing the storage key) |
| `js/syncscope.js`, `js/scopelog.js` | The sync scope: a look under the covers of sync. `scopelog.js` keeps the record of requests and puts everything into words, without touching the page, so `npm test` covers it; `syncscope.js` is its dialog |
| `js/qr.js` | A QR code encoder, for showing the setup code to a phone's camera. Our own, as the app takes no third-party code ([decision 19](../overview/docs/decisions.md)). `tools/make-qr-vectors.mjs` writes codes it draws to `test/qr-vectors.json`; `npm test` checks that file is current, and android-app's tests read every code in it with the decoder its scanner uses, so run android-app's `tools/update-vectors.sh` after it changes |
| `js/groups.js` | The dialog for a group of lists, and the choice of group for a list |
| `js/msimport.js` | The Import from Microsoft To Do part of the Your data dialog |
| `js/routes.js` | The address-bar format (`#/v/<view>/t/<task>`) |
| `js/shell.js` | The link to the [Windows app](../windows-app)'s native shell, which shows this page and notifies of its reminders ([decision 23](../overview/docs/decisions.md)). Does nothing in a browser. It lists the messages the two pass; `e2e/shell.spec.mjs` tests the page's side. After changing the web app, run `npm run vendor` in windows-app |
| `js/dnd.js` | Drag and drop: the browser's own for a mouse, and our own hold-then-drag for touch, both dropping through the same zones |
| `js/dom.js` | The few DOM helpers everything uses |
| `sw.js` | Service worker: offline cache |
| `vendor/` | Copies of the [store-js](../store-js) and [sync-s3-js](../sync-s3-js) libraries. Do not edit; see below |
| `tools/` | Development server, vendoring, icon and screenshot scripts |
| `stack/`, `.dockerignore` | Packaging as a container for deployment with `stack` |

## The library copies

The data layer and sync live in their own repositories so other apps can use
them. Because this app has no build step, it keeps copies:

```sh
npm run vendor       # refresh vendor/ (and e2e/vendor/) from ../store-js and ../sync-s3-js
```

Run that after changing either library. `npm test` fails if a copy is out of
date.

## Tests

```sh
npm test             # unit tests and consistency checks; nothing to install

npm install
npx playwright install chromium   # once
npm run test:e2e     # drives the real page in headless Chromium
```

Playwright starts the server itself, on port 8124. The sync tests start their
own stand-in S3 server (`e2e/vendor/fake-s3.mjs`).

The sync tests can also run through a real S3-compatible server, which CI does
with [SeaweedFS](https://github.com/seaweedfs/seaweedfs):

```sh
docker run --rm -p 127.0.0.1:9100:8333 \
  -v "$PWD/e2e/seaweedfs-s3.json:/etc/seaweedfs/s3.json:ro" \
  chrislusf/seaweedfs server -s3 -s3.config=/etc/seaweedfs/s3.json

S3_TEST_ENDPOINT=http://localhost:9100 S3_TEST_ACCESS_KEY=testaccesskey \
  S3_TEST_SECRET_KEY=testsecretkey npx playwright test e2e/sync.spec.mjs
```

That server also works for trying sync by hand: URL
`http://localhost:9100`, any bucket name, and those two keys.

## Screenshots

`screenshots/` holds pictures of the app for this README and the web site.
After a change that alters how the app looks, take them again and commit them:

```sh
npm run screenshots  # needs npm install and Chromium, as the browser tests do
```

They show the demo tasks of [store-js](../store-js/demo/README.md), of which
`npm run vendor` keeps a copy in `e2e/vendor/`. The clock, time zone and font
are fixed (`tools/make-screenshots.mjs`), so that a picture should change only
when the app or the demo tasks do.

## Things to know when changing it

- **Adding, renaming or removing a file** the app loads: update the `ASSETS`
  list in `sw.js` (a test checks it), and change the `CACHE` name there if
  something was removed or renamed. A new top-level file or directory also
  needs allowing in `.dockerignore`, or the container will not serve it (a
  test checks that too).
- **The service worker is not registered on localhost**, so that you are never
  looking at cached files while developing. Add `?sw` to the address to turn it
  on there.
- Once deployed, the service worker serves the cached app and updates it in the
  background, so a new version appears the second time the app is opened.
- **The icon** is `tools/icon-source.png`: a square picture of the mark on a
  white background. Every icon the app uses, including `favicon.ico`, is made
  from it by `node tools/make-icons.mjs`. Replace the file and run that to
  change the icon.

## License

Copyright (c) 2026 Bozeman Pass, Inc. The source is available to read, review
and test, and to host for yourself or within your own organization, but it is
not open source: it may not be offered to others as a service, redistributed,
or used to make another product. The terms are in [LICENSE.txt](LICENSE.txt),
the files in `vendor/` included. The same license is in the
[store-js](../store-js), [sync-s3-js](../sync-s3-js), [cli](../cli) and
[windows-app](../windows-app) repositories: change all five together. The reasons are in
[decision 33](../overview/docs/decisions.md).
