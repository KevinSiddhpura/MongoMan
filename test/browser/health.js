import assert from 'node:assert/strict';
import { button, connectTo, inBrowser, part, visit } from '../helpers/browser.js';
import { waitFor } from '../helpers/harness.js';
import { rs, solo } from '../helpers/setup.js';

inBrowser('Health shows every server at once, stays still while they answer, and remembers its figures', async (page) => {
  await connectTo(page, button(page, 'Connect to a server'), solo, 'Alpha');
  await visit(page, 'connections');
  await connectTo(page, button(page, 'New connection'), rs, 'Beta');
  // The figures are held back, so there's time to look at the page without them.
  let hold = true;
  await page.route('**/api/health', async (route) => {
    const answer = await route.fetch();
    const list = await answer.json();
    await route.fulfill({ response: answer, json: hold ? list.map((c) => ({ ...c, state: 'connecting', busy: true, view: null, error: null })) : list });
  });
  await visit(page, 'health');
  const servers = page.getByRole('group', { name: 'Choose a server' });
  const boxes = async () => Promise.all(['Alpha', 'Beta'].map(async (name) => { const { y, height } = await servers.getByRole('button', { name: new RegExp(`^${name}`) }).boundingBox(); return [y, height]; }));
  await page.getByText('Waiting for the first servers to answer…').waitFor();
  const before = await boxes();
  hold = false;
  await part(page, 'Disk space').waitFor();
  assert.deepEqual(await boxes(), before, 'nothing in the list moved');

  await servers.getByRole('button', { name: /^Beta/ }).click();
  await part(page, 'Beta').waitFor();
  await visit(page, 'home');
  hold = true;
  await visit(page, 'health');
  assert.equal(await part(page, 'Beta').getByRole('region', { name: 'Disk space' }).isVisible(), true, 'the last figures are there at once');
  await servers.getByText('Updating').first().waitFor();
  hold = false;
  await servers.getByText('Updating').first().waitFor({ state: 'hidden' });

  // One that was removed meanwhile doesn't come back, not even for a moment.
  await visit(page, 'connections');
  await button(page, 'More for Beta').click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await button(page.getByRole('alertdialog'), 'Remove').click();
  await page.getByText('Connection removed').first().waitFor();
  let answer;
  const held = new Promise((r) => { answer = r; });
  await page.route('**/api/health', async (route) => { await held; await route.fallback(); });
  await visit(page, 'health');
  await servers.getByRole('button', { name: /^Alpha/ }).waitFor();
  assert.equal(await servers.getByRole('button', { name: /^Beta/ }).count(), 0);
  answer();
  await servers.getByText('Updating').first().waitFor({ state: 'hidden' });

  await servers.getByRole('button', { name: /^Alpha/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Slow operations' }).click();
  await part(page, 'Alpha').getByRole('radio', { name: /^Slow operations/, checked: true }).waitFor();
  await servers.getByRole('button', { name: /^Alpha/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Explore its data' }).click();
  await waitFor(() => page.evaluate(() => window.location.hash === '#/explore'), 'Explore to open', 5000);
});
