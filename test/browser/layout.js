// Whether every page fits in the windows people use on a laptop or a desktop. Phones are out of scope.
import assert from 'node:assert/strict';
import { button, connectTo, inBrowser, part, visit } from '../helpers/browser.js';
import { waitFor } from '../helpers/harness.js';
import { dst, rs } from '../helpers/setup.js';

// What's left for the page on common screens is often a little less, so the smallest one stands for those.
const SIZES = [[1280, 640], [1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080], [2560, 1440]];
const ROUTES = ['home', 'connections', 'explore', 'health', 'move', 'compare', 'people', 'backup', 'restore', 'import', 'export', 'history', 'help', 'settings'];
const LONG = 'a_rather_long_database_name_that_somebody_really_used';

/** Runs in the page. Says what doesn't fit, in words. */
function misfits() {
  const found = [];
  const root = document.documentElement;
  const [width, height] = [root.clientWidth, root.clientHeight];
  const name = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 50)}"`;
  if (root.scrollWidth > width) found.push(`the page is ${root.scrollWidth - width}px too wide`);
  const screen = document.querySelector('.screen');
  if (!screen) found.push('the page isn\'t shown as one screen');
  else if (root.scrollHeight > height) found.push(`the page is ${root.scrollHeight - height}px too high`);
  // A wide table may scroll sideways in its own box. Nothing else should.
  for (const el of document.querySelectorAll('.screen, .panes, .panes > *, .split-list, .split-page, header, header *, [role=dialog]')) {
    const { overflowX, display } = getComputedStyle(el);
    if (!el.closest('.sr-only') && display !== 'inline' && overflowX !== 'visible' && overflowX !== 'clip' && el.scrollWidth > el.clientWidth + 1) found.push(`${name(el)} scrolls sideways`);
  }
  // The parts of a page are cut off without a scrollbar when they're too wide, so they count too.
  for (const el of document.querySelectorAll('button, a, input, select, textarea, h1, h2, h3, .panes > *, .split > *, [role=dialog]')) {
    const box = el.getBoundingClientRect();
    if (!box.width || el.closest('.sr-only, [aria-hidden=true], [data-slot=table-container]') || !el.checkVisibility({ visibilityProperty: true })) continue;
    if (box.left < -1 || box.right > width + 1) found.push(`${name(el)} is outside the window`);
    if (el.matches('button, a') && getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1) found.push(`the text of ${name(el)} doesn't fit in it`);
  }
  // The top bar and the buttons at the end are always in view, and nothing in the top bar lies over something else.
  const bar = document.querySelector('header.title-bar > div');
  for (const el of bar.children) if (el.nextElementSibling && el.getBoundingClientRect().right > el.nextElementSibling.getBoundingClientRect().left + 1) found.push(`${name(el)} lies over what's next to it in the top bar`);
  for (const el of [bar, ...(screen?.querySelectorAll(':scope > .panes ~ * button') ?? []), ...document.querySelectorAll('[role=dialog]')]) {
    const box = el.getBoundingClientRect();
    if (box.top < -1 || box.bottom > height + 1) found.push(`${name(el)} is cut off at the top or bottom`);
  }
  for (const pane of document.querySelectorAll('.screen > .panes')) if (pane.clientHeight < 120) found.push(`only ${pane.clientHeight}px is left for what the page is about`);
  return found;
}

/** Looks at what's open now in every size, and says everything that's wrong at once. */
async function fits(page, what) {
  const wrong = [];
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    // The page needs a moment to hear about its new size. What's really wrong is still wrong after that.
    let problems;
    await waitFor(async () => { problems = await page.evaluate(misfits); return !problems.length; }, 'the page to fit', 1500).catch(() => {});
    wrong.push(...problems.map((problem) => `${what}, ${width} by ${height}: ${problem}`));
  }
  return wrong;
}
async function everyPage(page, when) {
  const wrong = [];
  const asked = new Set(); // What a page is still waiting for, because it looks different with an answer.
  page.on('request', (r) => asked.add(r));
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (r) => asked.delete(r));
  for (const route of ROUTES) {
    await visit(page, route);
    await waitFor(() => !asked.size, `what ${route} asked for`, 20000);
    wrong.push(...await fits(page, `${route} ${when}`));
  }
  return wrong;
}
const none = (wrong) => assert.deepEqual(wrong, []);

inBrowser('every page fits before anything is connected', async (page) => none(await everyPage(page, 'without a server')));

inBrowser('every page fits with two servers and long names, and so does every step of a move', async (page) => {
  await rs.client.db(LONG).collection('orders_with_everything_that_was_ever_sent').insertMany(Array.from({ length: 60 }, (_, i) => ({ _id: i, customer: `Customer number ${i}`, note: 'A sentence that goes on for a while. '.repeat(8), address: { street: '1 Market Street', country: 'PT' } })));
  await rs.client.db('shop').collection('people').insertOne({ name: 'Asha' });
  const wrong = [];
  await visit(page, 'move');
  await button(part(page, 'Copy from'), 'New connection').click();
  const form = page.getByRole('dialog', { name: 'New connection' });
  await form.waitFor();
  wrong.push(...await fits(page, 'the form for a new connection'));
  await button(form, 'Go back').click();
  await connectTo(page, button(part(page, 'Copy from'), 'New connection'), rs, 'The old server in the office, second floor');
  await connectTo(page, button(part(page, 'Copy to'), 'New connection'), dst, 'The new server in the data centre');
  wrong.push(...await everyPage(page, 'with two servers'));

  await visit(page, 'connections');
  await button(page, 'More for The old server in the office, second floor').click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit this connection' });
  await edit.getByLabel('Group (optional)').fill('A client with quite a long name, really');
  wrong.push(...await fits(page, 'the form for editing a connection'));
  await button(edit, 'Save').click();
  await edit.waitFor({ state: 'hidden' });
  for (const name of ['Tiles', 'Details', 'Rows']) {
    await page.getByRole('radio', { name }).click();
    wrong.push(...await fits(page, `Connections as ${name.toLowerCase()}`));
  }

  await visit(page, 'health');
  await page.getByText('Taking the first reading').first().waitFor({ state: 'hidden' });
  wrong.push(...await fits(page, 'Health with its figures'));

  await visit(page, 'explore');
  await page.getByRole('navigation', { name: 'Databases and collections' }).getByRole('button', { name: new RegExp(`^${LONG}`) }).click();
  await page.getByRole('navigation', { name: 'Databases and collections' }).getByRole('button', { name: /^orders_with/ }).click();
  await page.getByRole('article').first().waitFor();
  wrong.push(...await fits(page, 'documents in Explore'));
  await page.getByRole('radio', { name: 'Table' }).click();
  await page.getByRole('table').waitFor();
  wrong.push(...await fits(page, 'documents as a table'));

  await visit(page, 'move');
  await button(page, 'Next: check both servers').click();
  await page.locator('button:enabled', { hasText: 'Next: choose what to copy' }).waitFor();
  wrong.push(...await fits(page, 'the Check step'));
  await button(page, 'Next: choose what to copy').click();
  await button(page, 'Review the move').waitFor();
  wrong.push(...await fits(page, 'the Choose step'));
  await button(page, 'Review the move').click();
  const review = page.getByRole('dialog', { name: 'Review the move' });
  await review.waitFor();
  wrong.push(...await fits(page, 'the review of a move'));
  await button(review, 'Start copying').click();
  await page.getByRole('heading', { name: 'Both sides match', level: 1 }).waitFor();
  wrong.push(...await fits(page, 'the Verify step'));
  await button(page, 'Back').click();
  await page.getByRole('heading', { name: 'Everything is copied', level: 1 }).waitFor();
  wrong.push(...await fits(page, 'the Copy step'));
  none(wrong);
});
