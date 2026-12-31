import assert from 'node:assert/strict';
import { button, connectTo, inBrowser } from '../helpers/browser.js';
import { solo } from '../helpers/setup.js';

/** Opens a collection with this many cups in it. */
async function openCups(page, many) {
  await solo.client.db('shop').collection('cups').insertMany(Array.from({ length: many }, (_, i) => ({ _id: `cup-${String(i + 1).padStart(2, '0')}`, colour: i % 2 ? 'red' : 'blue' })));
  await connectTo(page, button(page, 'Connect to a server'), solo, 'Shop');
  await button(page, 'Open Shop').click();
  const list = page.getByRole('navigation', { name: 'Databases and collections' });
  await list.getByRole('button', { name: /^shop/ }).click();
  await list.getByRole('button', { name: /^cups/ }).click();
  await page.getByRole('article', { name: 'Document cup-01' }).waitFor();
}

inBrowser('a search that\'s being typed stays while looking at other pages of the last one', async (page) => {
  await openCups(page, 45);
  const [field, value] = ['Field', 'Value'].map((name) => page.getByLabel(name, { exact: true }));
  await field.fill('colour');
  await value.fill('red');

  await button(page, 'Next').click();
  await page.getByText('21 to 40 of 45').waitFor(); // Still everything, because nobody pressed Search.
  await page.getByLabel('Documents per page').selectOption('50');
  await page.getByText('1 to 45 of 45').waitFor();
  assert.deepEqual([await field.inputValue(), await value.inputValue()], ['colour', 'red']);

  await button(page, 'Search').click();
  await page.getByText('1 to 22 of 22').waitFor();
});

inBrowser('deleting the only document on the last page shows the page before it', async (page) => {
  await openCups(page, 21);
  await page.getByRole('switch', { name: 'Allow changes' }).click();
  await button(page, 'Next').click();
  await button(page, 'Delete document cup-21').click();
  await button(page.getByRole('alertdialog', { name: 'Delete this document?' }), 'Delete').click();
  await page.getByText('1 to 20 of 20').waitFor();
});

inBrowser('bad news stays on screen until it\'s closed', async (page) => {
  await page.clock.install();
  await page.reload();
  await button(page, 'Explore your data').waitFor(); // What had already happened when the page opened isn't news.
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const state = await response.json();
    await route.fulfill({ response, json: { ...state, notices: { native: false, list: [{ id: 'one', at: 1, title: 'An automatic backup didn\'t work', text: 'Shop: Couldn\'t connect', bad: true }] } } });
  });
  await page.clock.runFor(16_000); // The page looks for news every 15 seconds.
  const close = button(page, 'Close this message');
  await close.waitFor();
  await page.clock.runFor(10_000);
  await close.click();
  await close.waitFor({ state: 'hidden' });
});
