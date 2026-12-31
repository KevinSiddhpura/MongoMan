import { useState } from 'react';
import { useApp } from '@/lib/store';
import { ArrowRight } from 'lucide-react';
import { cn } from 'cn';
import { Field, Intro, Panes, Screen } from '@/components/common/bits';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';

const WANT = 'I want to…';
const TOPICS = [
  ['The basics', [
    ['What does MongoMan do?', 'It lets you look through your MongoDB data, move databases from one server to another, compare two databases, make and restore backups, import Excel, CSV and JSON files, and save collections as files. When it copies from a server, that server is only read, never changed.'],
    ['Where are my passwords kept?', 'In memory while the app is open. If you tick "Remember the password", it\'s also kept in the data folder, encrypted. The key is locked by your own sign-in on this computer, using Windows data protection, the Mac Keychain or the Linux keyring. Passwords are only ever sent to your own servers.'],
    ['How do I make it forget a password?', 'On Connections, choose Edit for that server, untick "Remember the password" and save. Removing the connection does it too.'],
    ['Can I change how my servers are listed?', 'Yes. On Connections, choose Rows, Tiles or Details at the top of the list. To put servers in a group, choose Edit for one and type the name of its group. Use the same name for the others that belong with it. Press the pencil next to a group to rename it, or its name to fold it up. To take a server out of its group, empty that field. You see the groups everywhere you pick a server.'],
    ['Can I right-click things?', 'Yes. Right-click a server, a group, a database, a collection, a document or almost any other row with buttons, and you get a menu of what you can do with it. What changes data is only there when changes are allowed. Press Shift while you right-click for the browser\'s own menu.'],
    ['Can I copy a server\'s address?', 'Yes. On Connections, press the copy button of a server. In tiles, it\'s in the menu with the three dots. "Copy without password" puts <password> in its place, so it\'s safe to share. "Copy with password" is ready to use in your app or another tool. Windows keeps that one out of its clipboard history, and MongoMan clears it after 60 seconds or when it closes. Until then, other programs you run can read it.'],
    ['Why can\'t I copy an address with its password?', 'MongoMan may not have the password any more, because it forgets it when it closes unless you tick "Remember the password". Connect once and type it, then copy again. It can\'t look up a password in Atlas. On a Mac or Linux, only the address without the password can be copied.'],
    ['What is stored when I save a connection?', 'Its name, group, address and username, in the data folder next to the app. The password is kept too if you tick "Remember the password", but encrypted. Otherwise you type it once each time you start MongoMan.'],
    ['How long does a server stay connected?', 'Until you disconnect it or close MongoMan. That makes switching between saved servers instant. If the network drops for a moment, it connects again by itself. Connections shows which ones are open, with a Disconnect button. A server you didn\'t save closes when another one takes its place.'],
    ['Can I close the browser?', 'Yes. The work runs in the MongoMan window. If you close that window, a move pauses and you can resume it from Past moves. A backup, restore, import or export has to be started again.'],
    ['Why does the page say I should open MongoMan the usual way?', 'The page only works when MongoMan opens it itself, so other programs on your computer can\'t use it. A bookmark works until MongoMan is started again. Start MongoMan the way you always do. If it\'s already running, that only opens the page.'],
    ['Can MongoMan start by itself?', 'Yes. Turn on "Start MongoMan when I sign in to this computer" in Settings. It then runs without a window. Start it the usual way to open it in your browser, and close it with the power button at the top. What it does is listed in background.log in the data folder.'],
    ['How do I get a new version?', 'A small window tells you when there is one. Press "Update now" and it does the rest, or "Later" to go on working. It then stays quiet about that version, and you can open the window again at the bottom of any page. If something is still running, it waits for that first. Nothing is ever installed by itself. Your saved connections, passwords, backups and past moves aren\'t touched.'],
    ['What changed in the new version?', 'After an update, MongoMan shows what\'s new. To read it again, press the version number at the bottom of any page.'],
    ['What if a new version doesn\'t work?', 'If it doesn\'t start, MongoMan puts the version from before back by itself and tells you. Each download is also checked against the fingerprint GitHub gives for it, so a damaged one is never installed.'],
    ['Does MongoMan send anything over the internet?', 'Only to the servers you connect. Once a day it also asks GitHub for the number of the newest version, without anything about you or your data. Like any website, GitHub sees your internet address. You can turn this off in Settings.']]],
  ['Exploring', [
    ['Can I change something by accident?', 'Not while "Allow changes" is off. It starts off every time you connect. Once it\'s on, deleting always asks first.'],
    ['Can I undo a change?', 'Yes, for single documents. After an edit or a deletion, press "Undo" above the documents. It works for the last 50 changes, until you disconnect or close MongoMan. If someone changed the document after you, nothing is undone, so their change isn\'t lost.'],
    ['A search takes too long. Can I stop it?', 'Yes. Press Stop next to "Searching…". The server stops working on it too, and you see what was there before.'],
    ['Are there keyboard shortcuts?', 'Yes, in Explore. Ctrl+Enter runs a search or an aggregation. While you edit or add a document, Ctrl+S saves it. On a Mac, use Cmd.'],
    ['Can I save what I found to a file?', 'Yes. Press "Export" next to a search or an aggregation. It saves everything it finds, not only the page you see.'],
    ['What are rules?', 'They decide which documents a collection accepts, such as "every order needs a number". Open the Rules tab of a collection. MongoMan can suggest rules from the documents you have, and shows which ones would break them. Documents that are already there stay as they are.'],
    ['Why can\'t I save my edit?', 'Usually because someone, or your app, changed the same document while you were editing. Search again to get the newest version, then make your change.'],
    ['Why can\'t I edit a document in a view?', 'A view is a saved search on another collection. Open that collection to edit the document.'],
    ['What is an aggregation?', 'A list of steps that documents go through, such as "keep the open orders", then "add up the total for each city". The result is only shown, not saved.']]],
  ['Moving', [
    ['What is a replica set?', 'Several MongoDB servers that hold the same data, so one can take over if another fails. Atlas always uses one. Live sync needs one on the source side, even if it has just a single member.'],
    ['What is a standalone server?', 'A single MongoDB server on its own. It copies fine, but only as a one-time copy.'],
    ['How do I know if a server is healthy?', 'Open Health. It connects to all your saved servers by itself, reads their memory, connections, load, disk space and slow operations every 5 seconds, and says what each one means and what to do. It only reads.'],
    ['Why does a server in Health need its password?', 'You didn\'t tick "Remember the password" for it, so it can\'t connect by itself. Choose it, type the password and tick that box. A wrong password is never tried twice, because some servers lock you out.'],
    ['Can MongoMan warn me when a server has a problem?', 'Yes. On the Health page, turn on "Watch my servers while MongoMan is open" under Past days. While MongoMan is open, it then looks at every saved server every 5 minutes, and tells you if one can\'t be reached or needs attention twice in a row. It also keeps the figures of the past week. Servers without a remembered password are left out.'],
    ['Can I compare two databases without moving anything?', 'Yes. Open Compare databases in the Move menu, and pick any two, on one server or on two. You see which collections, documents, indexes and settings are different. Both are only read.'],
    ['Why does Health say something can\'t be seen?', 'MongoDB only shows these figures to users with the "clusterMonitor" role, which an admin can add. Smaller Atlas plans leave some out for everyone.'],
    ['Can I change or delete many documents at once?', 'Yes. In Explore, turn on "Allow changes", search for the documents, then press "Change all" or "Delete all". You see how many match, with examples, before anything happens. You can have the collection backed up first.'],
    ['Can I undo a change to many documents?', 'Not directly. If you left the backup ticked, restore that file under a new database name, then compare the two or move the documents you need.'],
    ['Can I keep a search for later?', 'Yes. In Explore, fill in a search, open "Saved searches" and choose "Save this search". Run it again from the same menu. It works the same for aggregations. The last 15 you ran are there too, and you can also clear them.'],
    ['Where are my searches kept?', 'In the data folder on this computer, as readable text, including the values you searched for. They\'re removed when you delete them, or when you remove that saved connection.'],
    ['What is an index?', 'A lookup list that makes searches fast. Indexes are copied for you.'],
    ['What isn\'t copied?', 'Sharding settings, and Atlas extras such as Search indexes and triggers. Users and roles are copied on their own page, under Move.'],
    ['How do I copy users and roles?', 'Open Users and roles in the Move menu, tick the users and press Copy. Custom roles they need come along, and someone who\'s already on the new server is left as they are.'],
    ['Do copied users keep their password?', 'Yes, if your login on both servers is allowed to do that, for example with the root role. The password is copied in scrambled form, so nobody sees it. Otherwise you can set a new one for each user.'],
    ['Can I copy users to or from Atlas?', 'No. Atlas keeps its users on its own website, under Database Access, so they have to be added there.']]],
  ['Backups and files', [
    ['Should I back up or export?', 'Back up to keep a safe copy you can restore later. Export when you want to open the data in another program, such as a spreadsheet.'],
    ['Can backups run by themselves?', 'Yes. On the Back up page, open Automatic and choose a saved connection. They run while MongoMan is open, so it helps to let it start when you sign in, which you can turn on in Settings. If it was closed at the chosen time, one backup is made the next time you open it.'],
    ['Are old automatic backups deleted?', 'Only if you choose to keep the newest few. The new backup is read back and checked first, and only files made by that schedule are ever deleted.'],
    ['Can I restore a backup without MongoMan?', 'Yes. The file works with MongoDB\'s own mongorestore tool, using its --gzip and --archive options. A locked one has to be unlocked here first, which makes an ordinary copy.'],
    ['Can I put a password on a backup?', 'Yes. Tick "Lock it with a password" before you make it. The file is encrypted and only opens with that password. Nobody can recover it for you, so write it down somewhere safe.'],
    ['How do I know a backup still works?', 'Press "Check" next to it. MongoMan reads the whole file and compares every checksum. Nothing is changed.'],
    ['Can I restore only one collection?', 'Yes. Choose the backup, then untick what you don\'t need.'],
    ['Will restoring overwrite my data?', 'No. A collection that already exists is skipped. To restore it anyway, give the database a different name.'],
    ['Why do some cells in my CSV start with an apostrophe?', 'Text that starts with =, +, - or @ could run as a formula in a spreadsheet. The apostrophe stops that, and importing the file here takes it off again.'],
    ['How do I import an Excel file?', 'Choose the file under Import, then pick the sheet. Each row becomes a document, and each column a field. Formulas count as the value they show. An older .xls file, or one with a password, has to be saved as .xlsx in Excel first.'],
    ['Can an import change data I already have?', 'No, it only adds documents. One whose _id is already used is left out, and you\'re told how many were.'],
    ['What happens if my file has a mistake in it?', 'The whole file is checked first. If something can\'t be read, you\'re told which line it\'s on, and nothing is saved.'],
    ['How does it know what a column holds?', 'It looks at every value. A column only becomes numbers or dates if all its values are. Codes such as 007 stay text. You can change each column yourself.']]],
];
/** The answers that are different in the Windows app, which has a window of its own instead of a browser. */
const IN_APP = {
  'Can I close the browser?': ['Can I close the window?', 'Yes. MongoMan stays next to the clock and goes on with its work. Click that icon to open it again, or right-click it to quit. If you\'d rather have it quit when you close the window, turn off "Keep running when I close the window" in Settings. It then asks first if something is still running.'],
  'Can MongoMan start by itself?': ['Can MongoMan start by itself?', 'Yes. Turn on "Start MongoMan when I sign in to this computer" in Settings. It then starts without a window. Click its icon next to the clock to open it.'],
  'What if a new version doesn\'t work?': ['What if a new version doesn\'t work?', 'If it doesn\'t start, MongoMan puts the version from before back by itself and tells you. Each download is also checked against the fingerprint GitHub gives for it, so a damaged one is never installed. Now and then a version needs a full download, because it comes with a newer MongoMan.exe. Then close MongoMan and unzip the new one over the same folder. Your data and backups folders stay.'],
};
/** Only the Windows app has these. */
const ONLY_APP = [
  ['Where does MongoMan keep my things?', 'In the data and backups folders, next to MongoMan.exe. To move MongoMan to another place, quit it and move the whole folder. If you start it when you sign in, turn that on again afterwards. Saved passwords only open for you, on this computer.'],
  ['Where can I see what MongoMan did?', 'Right-click its icon next to the clock and choose Show log. Passwords are never in it.'],
];
/** What people come to do, and the page for it. */
const JOBS = [
  ['Find a customer, an order or anything else', 'Pick a field and a value, and save the searches you use often.', 'explore'],
  ['Put a spreadsheet into MongoDB', 'Excel or CSV. Pick the sheet, then check the columns.', 'import'],
  ['Move from this computer to Atlas', 'Or the other way round, or between any two servers.', 'move'],
  ['Let my app log in to the new server', 'Copy its user, with the same password.', 'people'],
  ['Open my data in Excel', 'Export a collection as CSV.', 'export'],
  ['Make a copy before I change something', 'One file you can restore later.', 'backup'],
  ['Back up every night by itself', 'Set it once, and old ones can tidy themselves up.', 'backup'],
  ['Fix the same mistake in many documents', 'Search for them, then see the change before you make it.', 'explore'],
  ['Stop bad data from being saved', 'Set rules, and see which documents break them.', 'explore'],
  ['Get back what I had before', 'Restore a backup under another name and compare.', 'restore'],
  ['See what changed between two databases', 'Down to single documents, on one server or on two.', 'compare'],
  ['Find out why everything is slow', 'See how busy the server is, and which searches take long.', 'health'],
  ['Hear about it when a server is in trouble', 'MongoMan can watch them, and keep a week of figures.', 'health'],
  ['Make the text bigger or calm the movement', 'Size, contrast, font and more.', 'settings'],
];
const Job = ([title, text, to]) => <a key={title} href={`#/${to}`} className="group flex items-center justify-between gap-4 border-b py-2 no-underline"><span><span className="block font-medium group-hover:underline">{title}</span><span className="block text-sm text-muted-foreground">{text}</span></span><ArrowRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" /></a>;
const Question = ([q, a]) => <AccordionItem key={q} value={q}><AccordionTrigger className="min-h-10 py-2">{q}</AccordionTrigger><AccordionContent className="max-w-[65ch] text-muted-foreground">{a}</AccordionContent></AccordionItem>;
/** A list in two halves next to each other, if there's room. */
const Halves = ({ list, children }) => { const half = Math.ceil(list.length / 2); return <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] items-start gap-x-10">{[list.slice(0, half), list.slice(half)].map((part, i) => part.length > 0 && <div key={i}>{part.map(children)}</div>)}</div>; };

export function Help() {
  const { desktop } = useApp();
  const topics = desktop ? TOPICS.map(([title, list], i) => [title, [...list.map((one) => IN_APP[one[0]] ?? one), ...(i ? [] : ONLY_APP)]]) : TOPICS;
  const [text, setText] = useState('');
  const [topic, setTopic] = useState(WANT);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  // A search looks through every subject.
  const shown = words.length ? topics.map(([title, list]) => [title, list.filter(([q, a]) => words.every((w) => `${title} ${q} ${a}`.toLowerCase().includes(w)))]).filter(([, list]) => list.length) : topics.filter(([title]) => title === topic);
  return (
    <Screen>
      <Intro title={<>Help <span className="text-to">and answers</span></>} art="help">Short answers to common questions. Updates, starting up, text size and colours are in <a href="#/settings" className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">Settings</a>.</Intro>
      <Panes cols="17rem 1fr">
        <div className="grid content-start gap-5 px-6 py-5">
          <Field type="search" label="Find an answer" placeholder="For example, password" value={text} onChange={(e) => setText(e.target.value)} />
          <nav aria-label="Subjects"><ul>{[WANT, ...topics.map(([title]) => title)].map((title) => { const on = !words.length && title === topic; return <li key={title}><button type="button" aria-current={on ? 'true' : undefined} onClick={() => { setTopic(title); setText(''); }} className={cn('min-h-10 w-full px-3 py-1.5 text-left font-medium hover:bg-muted', on ? 'bg-muted shadow-[inset_2px_0_0_var(--to)]' : 'text-muted-foreground')}>{title}</button></li>; })}</ul></nav>
        </div>
        <div className="grid content-start gap-5 px-6 py-5">
          <p role="status" className={words.length && !shown.length ? '' : 'sr-only'}>{words.length ? (shown.length ? `${shown.reduce((n, [, l]) => n + l.length, 0)} answers found` : 'Nothing matches. Try another word.') : ''}</p>
          {!words.length && topic === WANT && <section aria-label={WANT}><h2 className="display mb-2 text-xl">{WANT}</h2><Halves list={JOBS}>{Job}</Halves></section>}
          {shown.map(([title, list]) => <section key={title} aria-label={title}><h2 className="display mb-2 text-xl">{title}</h2><Accordion type="multiple"><Halves list={list}>{Question}</Halves></Accordion></section>)}
        </div>
      </Panes>
    </Screen>
  );
}
