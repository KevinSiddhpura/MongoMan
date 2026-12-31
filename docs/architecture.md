# How MongoMan is put together

MongoMan is a small Node.js server that only this computer can reach, and an interface that talks to it. The Windows app shows that interface in its own window, with Electron. It can also run in a console and the browser.

## Folders

| Folder | What's in it |
| --- | --- |
| `desktop/` | The Windows app. `main.js` is the window, the icon next to the clock and what starts the server. `pack.js` makes `MongoMan.exe` and the .zip |
| `windows.cmd`, `linux.command` | Start the app in a console and the browser instead, with Node.js |
| `src/` | The server. `start.js` runs it in a console, `server.js` opens it, `app.js` answers the interface, `login.js` lets it start when somebody signs in, `desktop.js` keeps the setting of the Windows app, `paths.js` says where files are kept, `notices.js` holds news that somebody has to hear without a page |
| `src/move/` | Copying between servers: checks, copying, live sync, comparing (also without a move), reports and saved progress |
| `src/backup/` | Backups, restoring, checking, schedules, and `lock.js` for the ones with a password |
| `src/files/` | Importing, exporting and choosing folders. `xlsx.js` reads Excel files |
| `src/explore/` | Looking at and changing data, bulk edit and delete, undo, rules, saved searches |
| `src/servers/` | Saved connections, the open ones everything shares, encrypted passwords, health, watching it, users and roles |
| `src/update/` | Looking for a new version, downloading, checking and installing it. `supervise.js` runs the server and puts updates in place |
| `src/news.json` | What's new in each version, newest first. MongoMan shows it, and it becomes the notes of the release on GitHub |
| `scripts/` | `pack.js` packs the app for a release, `notes.js` writes its notes |
| `src/shared/` | What the rest builds on: connecting, reading documents exactly, listing collections, saving files safely, the log |
| `test/` | Tests, in the same groups as `src/`. `recovery.test.js` is about things going wrong halfway. `browser/` uses the interface in a real browser, `helpers/` starts throwaway databases, `demo.js` opens the app with sample data |
| `ui/` | The source of the interface: `pages/`, `components/` and `lib/` |
| `public/` | The built interface. Made by `npm run ui:build`, so don't edit it by hand |
| `site/` | The landing page. Plain HTML, CSS and one small script, so there's nothing to build. It isn't part of the app or its updates |
| `docs/` | This page and the pictures in the README |
| `data/`, `backups/` | Made while using the app. Private, never committed, and never touched by an update |
| `.update/` | A new version before it's installed, and the version from before |

## Rules the code keeps to

- **The source is only read.** Moves, backups, exports and Health never write to it.
- **Nothing is replaced by surprise.** A move only changes collections it made itself, unless the person types a confirmation. Imports and restores never replace anything.
- **Passwords are never readable on disk.** They stay in memory, or encrypted if the person ticks "Remember the password". They're kept out of logs and error messages.
- **Passwords never go to the page.** The page doesn't need them, so no answer has a password in it. "Copy with password" is done by `clipboard.js`, which starts a small PowerShell script that puts the address on the clipboard, and takes it off again when its input closes.
- **Only this computer can connect.** The server listens on 127.0.0.1 and refuses requests from other sites.
- **Only our own page gets an answer.** `start.js` or `MongoMan.exe` makes a key at every start and hands it to the server, and each request needs it. The window adds it by itself. A browser is opened with a ticket, which it trades for the key once, because other people on the computer can see the address a browser is started with. It isn't a cookie, because programs on other ports would get those too. Without a key in `MONGOMAN_KEY` the server lets every program on this computer in. That's how it runs in an older `MongoMan.exe`, during development and in most tests.

## Decisions worth knowing

- **Exact copies.** Documents are read as raw BSON and compared byte for byte, because JavaScript objects reorder keys such as "10".
- **Resuming.** Copying follows the order of `_id` with `min()` and a hint, which works across mixed types, where `$gt` doesn't. Capped and time-series collections start again instead.
- **Live sync.** The change stream opens before copying starts. Only the changed `_id`s are written down, and each document is read again from the source afterwards, so repeating a step is harmless.
- **Finishing a sync.** The source's own clock is read after writes stop, and the sync ends once the stream has passed it.
- **Validators go last,** so old documents that break them are still copied.
- **Locked backups.** A file that ends in `.archive.gz.locked` is an ordinary backup, cut into 64 KB pieces that are each encrypted with AES-256-GCM. The key comes from the password through scrypt. Each piece is tied to its place, so a piece that's changed, swapped or missing is noticed. The layout is at the top of `lock.js`.
- **Undo is only in memory.** It keeps a document from before and after a change, and puts it back only if the document on the server is still byte for byte the one from after.
- **Watching servers** is off until somebody turns it on. It reads what Health reads, and speaks up after two bad looks in a row, so a short break in the network alarms nobody.
- **Excel files** are read as a stream, without a library. Only the parts with values are looked at, and what Excel stores as text is never taken for a number.

## The Windows app

```
MongoMan/
  MongoMan.exe, *.dll ...   Electron
  resources/app/            desktop/main.js, with its own copy of supervise.js and install.js
  app/                      src, public, node_modules and package.json. Updates replace this
  data/, backups/           made while using the app
```

- **The server is a separate process.** `MongoMan.exe` starts `app/src/server.js` with the Node.js inside Electron, and tells it through `MONGOMAN_HOME` where `data` and `backups` go. When the window's process is gone, the server saves its progress and closes.
- **The page gets no special rights.** It's sandboxed and has no preload script. The window asks the server through `/api/desktop` whether something is running, and learns the colours for its buttons from the page's `theme-color`.
- **Notifications** come from the window's process, because the page may not be loaded. The server sends them over its channel, but only to a `SHELL` of 2 or more. In an older one the page shows them.
- **There's no title bar.** The top bar of the page moves the window (`app-region` in `index.css`), and Windows draws its three buttons over the corner.

## Updates

1. `update.js` asks GitHub for the newest release. It only accepts a `MongoMan-x.y.z.tar.gz` from this repository that has a SHA-256 fingerprint.
2. The page offers it in a window, once for each version. `updates.json` in `data` remembers the version that was put off. What's new comes from the notes of the release, which are only ever shown as plain text.
3. After **Update now**, the file is downloaded, compared with the fingerprint, and unpacked in `.update/new`. It has to hold the right version and nothing outside the list in `install.js`.
4. Once nothing is running, the server closes with exit code 75. `supervise.js`, which has been waiting behind it, moves the old parts to `.update/old` and the new ones into place.
5. The new version has 60 seconds to show that it answers. If it doesn't, or the power goes, the old parts are moved back.

Keep this in mind when changing the app:

- An old version may be put back, so a new version must not change files in `data` in a way that the one before can't read. New files are fine. After going back to 1.2.5, schedules with a password make backups without a lock, because that version doesn't know about them.
- `supervise.js` and `install.js` run while files are being replaced. They only use what comes with Node.js, and import everything at the start.
- A copy with a `.git` folder or `ui/node_modules` never updates itself, so nobody's work is replaced.

- An update can't replace `MongoMan.exe`, Electron or `desktop/main.js`. If a new version of the server needs a newer one, raise `desktop` in `package.json` and `SHELL` in `desktop/main.js` together. Older Windows apps then ask for a full download. A higher `engines.node` does the same. Raise it for security updates of Electron too. If the server can also do without the newer part, raise only `SHELL`, so nobody has to download everything again.

To publish a version, change `version` in `package.json`, write what's new in `src/news.json`, and push a tag with the same number, such as `v1.2.0`. `.github/workflows/release.yml` does the rest.

## Working on it

```
npm ci              # once
npm test            # needs MongoDB installed, uses throwaway databases only
npx playwright-core install chromium  # once, only for the browser tests
npm run test:browser  # uses the built interface in a browser, so build it first
npm run demo        # opens the app with sample data
npm run ui:install  # once, only to change the interface
npm run ui:build    # after changing ui/
npm run desktop:install  # once, only for the Windows app
npm run desktop     # opens the Windows app from the source
```
