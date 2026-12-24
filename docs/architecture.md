# How MongoMan is put together

MongoMan is a small Node.js server that only this computer can reach, and an interface that opens in the browser.

## Folders

| Folder | What's in it |
| --- | --- |
| `windows.cmd`, `linux.command` | What people double-click to start the app |
| `src/` | The server. `start.js` runs it and puts updates in place, `server.js` opens it, `app.js` answers the interface, `login.js` lets it start when somebody signs in, `paths.js` says where files are kept |
| `src/move/` | Copying between servers: checks, copying, live sync, comparing, reports and saved progress |
| `src/backup/` | Backups, restoring and schedules |
| `src/files/` | Importing, exporting and choosing folders |
| `src/explore/` | Looking at and changing data, bulk edit and delete, saved searches |
| `src/servers/` | Saved connections, encrypted passwords, health, users and roles |
| `src/update/` | Looking for a new version, downloading, checking and installing it |
| `scripts/` | `pack.js` packs the app for a release |
| `src/shared/` | What the rest builds on: connecting, reading documents exactly, listing collections, saving files safely, the log |
| `test/` | Tests, in the same groups as `src/`. `recovery.test.js` is about things going wrong halfway. `helpers/` starts throwaway databases, `demo.js` opens the app with sample data |
| `ui/` | The source of the interface: `pages/`, `components/` and `lib/` |
| `public/` | The built interface. Made by `npm run ui:build`, so don't edit it by hand |
| `docs/` | This page and the pictures in the README |
| `data/`, `Backups/` | Made while using the app. Private, never committed, and never touched by an update |
| `.update/` | A new version before it's installed, and the version from before |

## Rules the code keeps to

- **The source is only read.** Moves, backups, exports and Health never write to it.
- **Nothing is replaced by surprise.** A move only changes collections it made itself, unless the person types a confirmation. Imports and restores never replace anything.
- **Passwords are never readable on disk.** They stay in memory, or encrypted if the person ticks "Remember the password". They're kept out of logs and error messages.
- **Only this computer can connect.** The server listens on 127.0.0.1 and refuses requests from other sites.

## Decisions worth knowing

- **Exact copies.** Documents are read as raw BSON and compared byte for byte, because JavaScript objects reorder keys such as "10".
- **Resuming.** Copying follows the order of `_id` with `min()` and a hint, which works across mixed types, where `$gt` doesn't. Capped and time-series collections start again instead.
- **Live sync.** The change stream opens before copying starts. Only the changed `_id`s are written down, and each document is read again from the source afterwards, so repeating a step is harmless.
- **Finishing a sync.** The source's own clock is read after writes stop, and the sync ends once the stream has passed it.
- **Validators go last,** so old documents that break them are still copied.

## Updates

1. `update.js` asks GitHub for the newest release. It only accepts a `MongoMan-x.y.z.tar.gz` from this repository that has a SHA-256 fingerprint.
2. After **Update now**, the file is downloaded, compared with the fingerprint, and unpacked in `.update/new`. It has to hold the right version and nothing outside the list in `install.js`.
3. Once nothing is running, the server closes with exit code 75. `start.js`, which has been waiting behind it, moves the old parts to `.update/old` and the new ones into place.
4. The new version has 60 seconds to show that it answers. If it doesn't, or the power goes, the old parts are moved back.

Keep this in mind when changing the app:

- An old version may be put back, so a new version must not change files in `data` in a way that the one before can't read.
- `start.js` and `install.js` run while files are being replaced. They only use what comes with Node.js, and import everything at the start.
- A copy with a `.git` folder or `ui/node_modules` never updates itself, so nobody's work is replaced.

To publish a version, change `version` in `package.json` and push a tag with the same number, such as `v1.1.0`. `.github/workflows/release.yml` does the rest.

## Working on it

```
npm ci              # once
npm test            # needs MongoDB installed, uses throwaway databases only
npm run demo        # opens the app with sample data
npm run ui:install  # once, only to change the interface
npm run ui:build    # after changing ui/
```
