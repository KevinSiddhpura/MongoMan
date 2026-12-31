<p align="center"><img src="docs/images/banner.png" alt="MongoDB with MongoMan. Look through your data, move it between servers, keep backups, and bring files in or out."></p>

<p align="center">
  <a href="#get-started"><b>Get started</b></a> &nbsp;&nbsp;
  <a href="#explore-your-data">Explore</a> &nbsp;&nbsp;
  <a href="#check-your-servers-health">Health</a> &nbsp;&nbsp;
  <a href="#move-databases-between-servers">Move</a> &nbsp;&nbsp;
  <a href="#back-up-and-restore">Back up</a> &nbsp;&nbsp;
  <a href="#import-and-export-files">Files</a> &nbsp;&nbsp;
  <a href="#your-data-is-safe">Safety</a> &nbsp;&nbsp;
  <a href="#for-developers">For developers</a>
</p>

MongoMan is a desktop app for MongoDB. Move databases between servers with live sync, compare them, schedule backups, watch server health, import Excel files, and edit documents in bulk. It runs on your own computer, with nothing else to install. You fill in a form, press a button, and it explains anything that goes wrong in plain words.

It works with MongoDB 4.4 to 9.0: on your own computer, on a hosted server, or in MongoDB Atlas.

<p><img src="docs/images/explore.png" alt="The Explore screen, showing open orders in a table, newest first"></p>

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/icons/explore.svg" width="36" height="36" alt=""><br><b>Explore your data</b><br>Search, sort and edit documents, one at a time or thousands at once.</td>
<td width="50%" valign="top"><img src="docs/images/icons/health.svg" width="36" height="36" alt=""><br><b>Check your servers</b><br>Memory, connections, load, disk space and slow operations, each explained. It can warn you when one is in trouble.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/icons/move.svg" width="36" height="36" alt=""><br><b>Move databases</b><br>Copy to another server, keep both in sync, then prove that everything arrived. Or just compare two databases.</td>
<td width="50%" valign="top"><img src="docs/images/icons/users.svg" width="36" height="36" alt=""><br><b>Copy users and roles</b><br>Bring logins to the new server, with the passwords they have now.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/icons/backup.svg" width="36" height="36" alt=""><br><b>Back up</b><br>One click, or every night by itself. Locked with a password if you like.</td>
<td width="50%" valign="top"><img src="docs/images/icons/restore.svg" width="36" height="36" alt=""><br><b>Restore</b><br>Put all or part of a backup back on any server, without replacing what's there.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/icons/import.svg" width="36" height="36" alt=""><br><b>Import files</b><br>Turn Excel, CSV and JSON into documents, and see them before they're saved.</td>
<td width="50%" valign="top"><img src="docs/images/icons/export.svg" width="36" height="36" alt=""><br><b>Export files</b><br>Save collections as CSV, JSON, JSON Lines or BSON.</td>
</tr>
</table>

<sub>The shop, its customers and its server addresses in these pictures are made up.</sub>

## Get started

MongoMan is made for laptops and desktops with 64-bit Windows 10 or 11.

1. **Download it.** On the [releases page](https://github.com/KevinSiddhpura/MongoMan/releases/latest), choose the file that ends in `-windows.zip`. It's about 150 MB, and 320 MB once it's unzipped.
2. **Unzip it.** Right-click the file and choose **Extract All**. Put the `MongoMan` folder somewhere you may save files, such as Documents, and not in Program Files.
3. **Open `MongoMan.exe`** in that folder. If Windows shows a warning, choose **More info**, then **Run anyway**. It appears because the app isn't signed with a paid certificate.

Everything MongoMan keeps is inside that folder. To move it to another place, quit MongoMan and move the whole folder.

### Closing the window

Closing the window leaves MongoMan running next to the clock, so moves, live sync and automatic backups go on. You get a notification when a move, backup, restore, import or export finishes while the window is closed, when an automatic backup doesn't work, and when a server you watch is in trouble.

- **Open it again:** click its icon next to the clock. If you don't see the icon, press the small arrow there first.
- **Quit:** right-click the icon and choose **Quit**, or press the power button at the top of the page.
- **See what it did:** right-click the icon and choose **Show log**. Passwords are never in it.

If you'd rather have it quit when you close the window, turn off **Keep running when I close the window** in **Settings**. It then asks first if something is still running.

<details>
<summary><b>Coming from the version that opens in your browser</b></summary>
<br>

1. If MongoMan starts when you sign in, turn that off in **Settings**.
2. Close the old MongoMan with the power button at the top of the page.
3. Move the `data` and `Backups` folders from the old MongoMan folder into the new one, next to `MongoMan.exe`. MongoMan renames `Backups` to `backups` by itself. Do this before you open the new one for the first time.
4. Open `MongoMan.exe`. Your connections, past moves and remembered passwords are there, as long as it's the same computer and Windows account. Choose your colours and text size once more, because those were kept by your browser.

An automatic backup that saves in the old folder keeps doing so, until you choose another folder on the **Back up** page.

You can also keep using the old version. It gets the same updates, but it stays in your browser. Updating doesn't turn it into the Windows app.

</details>

## Save your connections

<p><img src="docs/images/connections.png" alt="The Connections page as rows, with a laptop on top and a production server, an Atlas cluster and a staging server in a group"></p>

Give a connection a name when you connect, such as "Shop production", and next time it's one click away on the home screen and everywhere you pick a server. The **Connections** page lists them all: open, rename, disconnect, copy the address of or remove them there, or add a new one. A saved server stays connected until you disconnect it or close MongoMan, so switching between servers is instant. Health, automatic backups and the rest of the app share that connection.

Show your servers the way you like, with the switch on that page. MongoMan remembers it:

- **Rows** are quick to scan, also with a lot of servers.
- **Tiles** open with a click anywhere on them.
- **Details** has the list on the left, and everything about one server on the right.

With more than a few servers, put them in groups, such as "Production" or the name of a client. Choose **Edit** for a connection and type the group. Groups can be renamed and folded up, and you see them everywhere you pick a server.

Tick "Remember the password" and you won't be asked for it again. Without that, you type it once after starting MongoMan, and it's forgotten when you quit. To make the app forget a password, choose **Edit** for that connection.

## Explore your data

Explore opens on an overview of the server: its databases, their sizes and the largest collections. **Switch connection** at the top moves between your connected and saved servers without leaving the page, and a saved one opens where you left it.

- **Search** by picking a field, a comparison and a value, or write a MongoDB filter yourself. Save the searches you use often.
- **View** documents as a list or a table, with a colour for each kind of value. Edit, add, duplicate or delete them.
- **Change or delete many at once**, after seeing what will happen.
- **Undo** a single edit or deletion, until you disconnect.
- **Set rules** for what a collection accepts.
- **Look deeper** with fields, indexes and aggregations.

<table><tr>
<td width="50%" valign="top"><img src="docs/images/bulk.png" alt="Changing 4,206 returned orders to refunded, with the first three shown before and after"></td>
<td width="50%" valign="top"><img src="docs/images/aggregation.png" alt="An aggregation with three steps that adds up delivered orders for each city"></td>
</tr></table>

Explore starts as read-only. Nothing can be changed until you turn on **Allow changes**, and it turns off again each time you connect. If someone else changed a document while you were editing it, your save is refused so their change isn't lost.

<details>
<summary><b>Everything Explore can do</b></summary>
<br>

- **Search** by picking a field, a comparison and a value. You can also write a MongoDB filter yourself.
- **Save searches** you use often and run them again from the **Saved searches** menu, which also has the last 15 you ran. This works for aggregations too. They're kept for each connection and collection.
- **View** documents as a list or a table. MongoMan remembers which one you like. Press a column in the table to sort the whole collection by it.
- **Stop** a search that takes too long. Your server stops working on it too.
- **Use the keyboard**: Ctrl+Enter runs a search or an aggregation, and Ctrl+S saves the document you're editing.
- **Make the list of collections wider or narrower** by dragging its edge. A double-click puts it back.
- **Edit, add, duplicate and delete** documents, in the list and in the table.
- **Undo** the last edits and deletions of single documents, up to 50. If someone changed a document after you, nothing is undone, so their change isn't lost.
- **Export** everything a search or an aggregation finds, not only the page you see.
- **Rules** decide which documents a collection accepts. MongoMan suggests some from the documents you have, and shows which ones would break them before you save.
- **Change or delete many at once.** Set, rename or remove a field, or add to a number, in every document that matches your search. You see how many match and the first few before and after. The collection is backed up first unless you untick that, and you type its name to confirm.
- **Fields** shows which fields your documents have, what they hold and their most common values.
- **Indexes** lists each index with its size and how often it's used. Add or remove them there, and press **How fast is this?** on any search to see if it needs one.
- **Aggregation** builds a pipeline step by step, with an example for each step.
- **Collections and databases** can be created and deleted. To delete one, you type its name first.

</details>

Right-click a server, group, database, collection, document or almost any other row to see everything you can do with it.

## Check your servers' health

<p><img src="docs/images/health.png" alt="The Health page, with four servers doing fine and the figures of the production server"></p>

**Health** connects to all your saved servers by itself and shows how each one is doing right now. It says in plain words whether a figure is a problem and what to do about it. It reads again every 5 seconds, and changes nothing. A server whose password isn't remembered waits until you type it.

- **Memory:** how full MongoDB's working memory is, and how much is waiting to be saved to disk.
- **Connections:** how many are open, and how close that is to the most the server allows.
- **Load:** reads and writes a second, how long they take, and whether work is waiting in line.
- **Disk space:** how much is free on the disk that holds the data.
- **Slow operations:** everything that has been running for more than a second, which collection it's on, and whether it reads the whole collection. Only field names are shown, never the values someone searched for.

**Past days** keeps an eye on your servers while MongoMan is open. Turn it on, and every saved server is looked at every 5 minutes. You're told when one can't be reached or needs attention twice in a row, and charts show the past week. It's off until you turn it on.

MongoDB shows most of these only to users with the `clusterMonitor` role. Anything your user can't see is marked as not known, never as healthy.

## Move databases between servers

1. **Connect.** Fill in a form or paste a connection address. Works with your own computer, another server, replica sets, sharded clusters and MongoDB Atlas.
2. **Check.** Finds problems before anything is copied, and tells you how to fix them.
3. **Choose.** Pick databases or single collections, and rename databases on the way.
4. **Copy.** Copies documents, indexes, collection settings, validation rules and views. Pause and resume whenever you like, even after quitting MongoMan.
5. **Verify.** Compares both sides and gives you a report to download.

<table><tr>
<td width="50%" valign="top"><img src="docs/images/sync.png" alt="A production server and an Atlas cluster in sync, with the steps to switch over"></td>
<td width="50%" valign="top"><img src="docs/images/verify.png" alt="The Verify screen, showing that every collection matches on both sides"></td>
</tr></table>

It also has:

- **Live sync.** Your app keeps running while its data is copied. When you're ready, stop the app, press **Finish the move**, and switch over.
- **Replica set help.** If a replica set gives out addresses your computer can't reach, which is common with Docker, it explains why and offers a direct connection.
- **A speed limit**, so a busy server isn't slowed down.
- **Users and roles**, to copy logins to the new server with the passwords they have now, or with new ones. Custom roles come along, and users that are already there aren't changed. Atlas manages its users on its own website, so this doesn't work with Atlas.
- **Past moves**, to resume a paused move or download a report again as a web page, CSV or JSON.
- **Swap sides**, if you connected the two servers the wrong way round.

### Compare two databases

To find out what's different between two databases without moving anything, open **Compare databases** in the **Move** menu. Pick any two, on one server or on two. You see which collections are only on one side, how many documents are missing or different, with examples, and which indexes and settings don't match. Both are only read.

<p><img src="docs/images/people.png" alt="The Users and roles page, with two logins ticked to be copied to a new server"></p>

## Back up and restore

<p><img src="docs/images/backup.png" alt="The Back up page, with the server to save, and a button for each database"></p>

- **Back up in one click.** Save one database, or everything on a server, to a single compressed file. It holds documents, indexes, settings and views.
- **Automatic backups.** Every 6 hours, every day or every week, for any saved connection. They run while MongoMan is open or next to the clock, and a missed one is made the next time you start it. You can keep them all, or only the newest few. Old ones are deleted only after the new one has been checked, and only if that schedule made them. The **Automatic** tab shows the coming week, with the next backup marked. While one runs, you see how many documents were found and how many are saved.
- **Easy to find.** Backups go in the `backups` folder inside the MongoMan folder, unless you choose another one. If you delete or replace the MongoMan folder, move your backups out first. **View in folder** shows any of them in File Explorer.
- **Lock them with a password.** A locked backup is encrypted (AES-256-GCM) and only opens with its password. This works for automatic backups too. Nobody can recover a lost password, so write it down.
- **Check them.** **Check** reads a backup to its end and tells you whether it's still whole.
- **Restore anywhere.** Restore everything or only the collections you pick. Each backup is checked for damage as it's read. Collections that already exist are skipped, and you can restore a database under a new name.
- **No lock-in.** Backups use MongoDB's own archive format, so they also work with the official tools: `mongorestore --gzip --archive="your file"`. Files made by `mongodump --archive` can be restored in MongoMan too. A locked one needs an unlocked copy first, which **Unlock** makes.

<p><img src="docs/images/automatic.png" alt="The Automatic tab, with two schedules and the backups of the coming week"></p>

## Import and export files

<p><img src="docs/images/import.png" alt="The Import screen, with the columns of a CSV file and what each of them holds"></p>

### Import

Turn a spreadsheet or a JSON file into documents. Excel (`.xlsx`), CSV, JSON and JSON Lines work, the last three also when compressed as `.gz`.

- **See it first.** The first documents are shown the way they'll be saved. Rename a column, leave one out, or change what it holds.
- **Data types are worked out for you**, from every value in the file. Codes such as `007` stay text.
- **All or nothing.** The whole file is checked before anything is saved. A mistake is reported with its line number.
- **Only adds.** Documents that are already there are never changed. If an `_id` is already used, the new document is left out and counted.

In an Excel file you pick the sheet. Formulas count as the value they show. An older `.xls` file, or one with a password, has to be saved as `.xlsx` first.

### Export

| Format | Good for |
| --- | --- |
| CSV | Excel, Numbers and Google Sheets. Nested fields get their own columns, such as `address.city`. |
| JSON | Almost any other program |
| JSON Lines | Large collections and scripts |
| BSON | Exact copies with their indexes, for `mongorestore` |

Pick any collections, compress the files, limit how many documents to save, or export only the ones that match a filter.

## Start with your computer

In **Settings**, turn on **Start MongoMan when I sign in to this computer**. It then starts without a window, so automatic backups happen on time. To see it, click its icon next to the clock. It's off until you turn it on. If you move the MongoMan folder, turn it on again afterwards, and if you delete the folder, turn it off first.

## Updates

When there's a new version, a small window says so and shows what's new. Press **Update now** and MongoMan downloads the new version, verifies it, counts down a few seconds and comes back by itself. You can cancel until it restarts. If something is still running, such as a backup, it lets that finish first.

- **Your things stay.** Saved connections, passwords, past moves and backups aren't touched.
- **You see what changed.** What's new opens once after an update. Press the version number at the bottom of any page to read it again.
- **It can go back.** If the new version doesn't start, the one from before is put back by itself.
- **It's checked.** The download is compared with the fingerprint GitHub gives for it, and only used if they match.
- **Now and then it needs a full download,** because it comes with a newer `MongoMan.exe`. MongoMan tells you. Quit it, then unzip the new download over the same folder. Your `data` and `backups` folders stay.
- **It's your choice.** Nothing is installed until you press the button. **Later** keeps MongoMan quiet about that version, and you can open the window again at the bottom of every page. To stop the daily check, turn it off in **Settings**. **Check for updates** at the bottom of every page checks right away.

## Accessibility

<table><tr>
<td width="50%" valign="top"><img src="docs/images/settings.png" alt="The Settings page, with colours, text size and contrast"></td>
<td width="50%" valign="top"><img src="docs/images/light.png" alt="The Explore screen in light colours"></td>
</tr></table>

All of these are in **Settings**, the gear at the top.

- Light, dark or your device's colours, and a high contrast mode
- Text from 100% to 175%, wider spacing, and the easy-to-read Atkinson Hyperlegible font
- Labels without capital letters, underlined links, and bigger buttons
- Reduced movement, which also turns off the drifting pixels on Home
- Progress read out by screen readers, and an optional sound when something finishes
- Everything can be used with only a keyboard

## Your data is safe

- Exploring is read-only until you turn on **Allow changes**.
- Moving, backing up and exporting only read from the server your data is on.
- A move replaces nothing on the target unless you confirm it by typing "replace". A restore or an import never replaces anything.
- Passwords stay in memory until you quit MongoMan. They're only saved if you tick "Remember the password", and never as readable text. Each one is encrypted (AES-256-GCM), and the key is kept by Windows data protection. A copy of the `data` folder can't be opened on another computer or by another user. Programs running under your own account could still open it, so leave the box unticked on a shared account.
- **Copy address** leaves the password out unless you choose "Copy with password". That one is kept out of the Windows clipboard history and cleared after 60 seconds, or when MongoMan closes. Until then, other programs you run can read it, as with anything you copy.
- The app can only be reached from your own computer, and only by the window or page that MongoMan opened itself. It makes a new key every time it starts, and refuses programs and websites that don't have it. A program running under your own account could still find that key, as it could read your other files.
- It only talks to the servers you connect. Once a day it also asks GitHub which version is the newest, without sending anything about you or your data. You can turn that off in **Settings**.

Backups are only encrypted if you lock them with a password, and exports never are, so keep them somewhere safe. Make a backup before any migration, whichever tool you use.

## Good to know

- **MongoDB versions:** 4.4 to 9.0, the range the official MongoDB driver supports.
- **Live sync needs a replica set or sharded cluster as the source.** A standalone server gets a one-time copy, so stop your app from saving data while it runs.
- **Backups aren't a single moment in time.** Stop your app first if that matters.
- **Atlas manages its users on its own website**, so they can't be copied from here.

<details>
<summary><b>All the limits, in detail</b></summary>
<br>

- **MongoDB versions:** 4.4 to 9.0, the range the official MongoDB driver supports.
- **Live sync needs a replica set or sharded cluster as the source.** A standalone server gets a one-time copy, so stop your app from saving data while it runs.
- **Not copied:** sharding settings, Atlas Search indexes, Atlas triggers, and collections that use Queryable Encryption.
- **Time-series collections** are copied once and aren't kept in sync.
- **During live sync,** new collections and new indexes on the source aren't copied. MongoMan warns you before you finish the move, and Verify counts them as differences.
- **Backups aren't a single moment in time.** If your app saves data while a backup runs, each collection is saved at a slightly different moment. Stop the app first if that matters.
- **Time-series collections** can be exported as JSON or CSV, but not backed up or exported as BSON.
- **Changing many documents at once isn't all or nothing.** If it stops halfway, the documents already changed stay changed. The app tells you how many, and the backup made before it is there to compare with.
- **CSV can't hold everything.** Data types are simplified, and text that could run as a formula gets an apostrophe in front. Use a backup for a safe copy.
- **Dates in a CSV** are recognised when they're written like `2026-12-24` or `2026-12-24T18:30:00Z`. Others, such as `24/12/2026`, stay text, because the day and month could be mixed up.
- **If an import into an existing collection is cancelled or cut off,** the documents added so far stay, and you're told how many. A collection the import made itself is removed again.
- **Views and time-series collections** can be explored, but their documents can't be edited.
- **Aggregations can't save their results.** Steps that write to the server (`$out` and `$merge`) are refused.
- The `data` folder holds the progress of your moves. It also holds your saved connections, backup schedules, a week of health figures if you turned that on, and saved and recent searches, including the values you searched for. It never contains readable passwords, but it does contain server names, usernames, collection names and some document IDs, so don't share it.

</details>

## Report a problem or suggest something

Found a problem, want a new feature, or think an existing one should work differently? [Open an issue on GitHub](https://github.com/KevinSiddhpura/MongoMan/issues/new/choose). You need a free GitHub account.

- **For a problem,** say what you did, what you expected and what happened instead. Add your MongoDB version, the MongoMan version from the bottom of the page, and a screenshot if you can. Lines from **Show log** help too, but take out server names and addresses first.
- **For a new feature or a change,** say what you're trying to get done and how you'd like it to work.

Issues are public, so leave out passwords, connection addresses and private data.

## For developers

```sh
npm install
npm run demo   # opens the app next to two throwaway servers with sample data
npm test       # runs every test against real, temporary MongoDB servers
```

Both need `mongod` installed. If it isn't found, set `MONGOD` to its full path. Set `PORT` to use a port other than 4321.

To work on the Windows app:

```sh
npm run desktop:install
npm run desktop        # opens the window from the source
npm run desktop:pack   # makes release/MongoMan and the .zip. Only on Windows
node --test test/desktop/smoke.js   # tries out what was packed
```

To try the packed app yourself, copy `release/MongoMan` somewhere else first. Packing again stops if that folder has been used, so nobody's data is lost.

Without the window, `npm start` opens the app in your browser.

[How MongoMan is put together](docs/architecture.md) explains the folders and the rules the code keeps to. The engine is in `src`. The interface is in `ui`, made with React, Tailwind CSS and [shadcn/ui](https://ui.shadcn.com). Its built files are in `public` and are part of the repository, so people who only use the app never have to build anything.

To change the interface:

```sh
npm run ui:install
npm run ui:dev     # live preview. Run "node src/server.js" next to it, which starts the app without a key
npm run ui:build   # writes the files in public. Commit them with your change
```

To publish a new version, run `npm version 1.3.0 --no-git-tag-version` with the new number, write what's new at the top of `src/news.json`, starting each point with New, Better or Fixed, and commit both. Then push a tag with the same number, such as `v1.3.0`. GitHub runs the tests, packs the update and the Windows app, tries that out and publishes both, and everyone's MongoMan offers it within a day. [How updates work](docs/architecture.md#updates) has the details.

## Made by

[Kevin Siddhpura](https://github.com/KevinSiddhpura/)

## License

[MIT](LICENSE). The fonts and libraries inside the interface have their own licences, listed in [licenses.txt](public/licenses.txt).

The look is inspired by [ArtCraft](https://getartcraft.com). MongoMan isn't connected to ArtCraft or to MongoDB, Inc.
