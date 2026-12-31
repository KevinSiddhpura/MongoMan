// Getting into the page, and what it shows when something breaks.
import assert from 'node:assert/strict';
import { Key } from '../../src/key.js';
import { button, inBrowser, visit } from '../helpers/browser.js';

const key = new Key('secret');

inBrowser('the page only works when MongoMan opened it, and then in every tab', async (page) => {
  const locked = page.getByRole('heading', { name: 'Open MongoMan the usual way' });
  await locked.waitFor();
  const tab = await page.context().newPage();
  await tab.goto(`${page.url().split('#')[0]}#/ticket/${key.ticket()}`);
  await button(tab, 'New move').waitFor();
  assert.doesNotMatch(tab.url(), /ticket/, 'the ticket isn\'t kept in the address');
  await button(page, 'New move').waitFor(); // The other tab was waiting for the key.
  await tab.reload();
  await button(tab, 'New move').waitFor();
}, { key });

inBrowser('a page that breaks says so, and the rest still works', async (page, wrong) => {
  await page.route('**/api/connections', (r) => r.fulfill({ json: [null] }));
  await page.reload();
  await button(page, 'New move').waitFor();
  await visit(page, 'connections');
  await page.getByRole('heading', { name: 'This page couldn\'t be shown' }).waitFor();
  assert.ok(wrong.length);
  await visit(page, 'help');
  await page.getByRole('heading', { name: 'This page couldn\'t be shown' }).waitFor({ state: 'hidden' });
  await page.unroute('**/api/connections');
  await visit(page, 'connections');
  await button(page, 'Load again').click();
  await page.getByText('Nothing here yet.').waitFor();
  wrong.length = 0;
});

inBrowser('only Home has falling squares, and none when movement is reduced', async (page) => {
  const squares = page.locator('.flake');
  assert.equal(await squares.count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await squares.first().waitFor({ state: 'attached' });
  await visit(page, 'health');
  assert.equal(await squares.count(), 0);
});
