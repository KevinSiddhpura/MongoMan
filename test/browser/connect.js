import assert from 'node:assert/strict';
import { button, connectTo, copied, inBrowser, part, visit } from '../helpers/browser.js';
import { startMongod, waitFor } from '../helpers/harness.js';
import { rs, solo } from '../helpers/setup.js';

inBrowser('a server is connected, saved, closed and opened again', async (page) => {
  await solo.client.db('shop').collection('orders').insertMany([{ number: 1 }, { number: 2 }]);
  const servers = part(page, 'Connections');
  await connectTo(page, button(servers, 'Connect to a server'), solo, 'Shop test server');
  await servers.getByText('Shop test server').waitFor();
  await servers.getByText('Connected', { exact: true }).waitFor();

  await button(servers, 'Open Shop test server').click();
  const list = page.getByRole('navigation', { name: 'Databases and collections' });
  await list.getByRole('button', { name: /^shop/ }).waitFor();

  await visit(page, 'connections');
  await button(page, 'More for Shop test server').click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await page.getByText('1 saved, 0 connected').waitFor();
  await page.reload();
  await page.getByText('1 saved, 0 connected').waitFor();
  await button(page, 'Open Shop test server').click();
  await list.getByRole('button', { name: /^shop/ }).waitFor();
});

inBrowser('a server that doesn\'t answer is explained, and what was typed can be put right', async (page) => {
  await button(page, 'Connect to a server').click();
  const form = page.getByRole('dialog', { name: 'New connection' });
  await form.getByLabel('Server name or IP').fill('127.0.0.1');
  await form.getByLabel('Port', { exact: true }).fill('1'); // Nothing answers there.
  await form.getByLabel('Save it as (optional)').fill('Second try');
  await button(form, 'Connect').click();
  await form.getByRole('alert').getByText('What to do:').waitFor();
  await form.getByRole('heading', { name: 'If it doesn\'t connect' }).waitFor();
  assert.equal(await form.getByLabel('Save it as (optional)').inputValue(), 'Second try');

  await form.getByLabel('Port', { exact: true }).fill(String(solo.port));
  await button(form, 'Try again').click();
  await form.waitFor({ state: 'hidden' });
  await part(page, 'Connections').getByText('Second try').waitFor();
});

inBrowser('an address can be pasted, and it stays hidden', async (page) => {
  await visit(page, 'connections');
  await button(page, 'New connection').click();
  const form = page.getByRole('dialog', { name: 'New connection' });
  await form.getByRole('radio', { name: 'Paste an address' }).click();
  const address = form.getByLabel('Connection address');
  assert.equal(await address.getAttribute('type'), 'password');
  await address.fill(rs.uri);
  await button(form, 'Connect').click();
  await part(page, 'Connected, not saved').getByText(/Replica set/i).waitFor();
});

inBrowser('an address is copied without its password, or with it when asked', async (page) => {
  // What the page itself copies, because a browser in a test may not use the clipboard.
  await page.evaluate(() => { window.copies = []; navigator.clipboard.writeText = async (text) => { window.copies.push(text); }; });
  const copies = () => page.evaluate(() => window.copies);
  const db = await startMongod({ args: ['--auth'] });
  try {
    await db.client.db('admin').command({ createUser: 'boss', pwd: 'p@ss', roles: ['root'] });
    await visit(page, 'connections');
    await button(page, 'New connection').click();
    const form = page.getByRole('dialog', { name: 'New connection' });
    await form.getByRole('radio', { name: 'Paste an address' }).click();
    await form.getByLabel('Connection address').fill(`mongodb://boss:p%40ss@${db.addr}/?authSource=admin`);
    await form.getByLabel('Save it as (optional)').fill('Shop');
    await form.getByRole('checkbox', { name: /^Remember the password/ }).uncheck(); // Not every computer has a password store.
    await button(form, 'Connect').click();
    await form.waitFor({ state: 'hidden' });

    await button(page, 'Copy the address of Shop').click();
    await page.getByRole('menuitem', { name: 'Copy without password' }).click();
    await page.getByText('Address copied, without the password').first().waitFor();
    assert.deepEqual(await copies(), [`mongodb://boss:<password>@${db.addr}/?authSource=admin`]);
    assert.equal(copied.text, '');

    await button(page, 'Copy the address of Shop').click();
    await page.getByRole('menuitem', { name: 'Copy with password' }).click();
    await page.getByText(/It contains your password, and is cleared in 60 seconds/).first().waitFor();
    assert.equal(copied.text, `mongodb://boss:p%40ss@${db.addr}/?authSource=admin`);
    assert.equal((await copies()).length, 1, 'the page never had the password');
  } finally { await db.stop(); }
});

inBrowser('an address without a login is copied with one click', async (page) => {
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copy = text; }; });
  await connectTo(page, button(page, 'Connect to a server'), solo, 'Plain');
  await visit(page, 'connections');
  await button(page, 'Copy the address of Plain').click();
  await page.getByText('Address copied').first().waitFor();
  assert.match(await page.evaluate(() => window.copy), new RegExp(`^mongodb://127\\.0\\.0\\.1:${solo.port}/`));
});

inBrowser('servers are shown in the layout people choose, and each one can do everything', async (page) => {
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copy = text; }; });
  await connectTo(page, button(page, 'Connect to a server'), solo, 'First');
  await visit(page, 'connections');
  await connectTo(page, button(page, 'New connection'), rs, 'Second');
  const layout = (name) => page.getByRole('radiogroup', { name: 'Show as' }).or(page.getByRole('group', { name: 'Show as' })).getByRole('radio', { name });
  const list = page.getByRole('navigation', { name: 'Databases and collections' });
  assert.equal(await layout('Rows').getAttribute('aria-checked'), 'true');

  await layout('Tiles').click();
  await button(page, 'More for First').click();
  await page.getByRole('menuitem', { name: 'Copy address' }).click();
  await page.getByText('Address copied').first().waitFor();
  assert.match(await page.evaluate(() => window.copy), new RegExp(`:${solo.port}/`));
  await page.reload();
  assert.equal(await layout('Tiles').getAttribute('aria-checked'), 'true', 'it\'s remembered');
  // The whole tile opens the server, so not only its name.
  await page.getByRole('listitem').filter({ hasText: 'First' }).click({ position: { x: 20, y: 60 } });
  await list.waitFor();

  await visit(page, 'connections');
  await layout('Details').click();
  await page.getByRole('button', { name: /^First/ }).click();
  await part(page, 'About First').getByText(`127.0.0.1:${solo.port}`).waitFor();
  await page.getByRole('button', { name: /^Second/ }).click();
  const second = part(page, 'About Second');
  await button(second, 'Disconnect Second').click();
  await second.getByText('Not connected').waitFor();
  await button(second, 'Remove Second').click();
  await button(page.getByRole('alertdialog'), 'Remove').click();
  await part(page, 'About First').waitFor();
  await page.getByText('1 saved, 1 connected').waitFor();
  await button(page, 'Open First').click();
  await list.waitFor();
});

inBrowser('servers are put in a group, which can be renamed and folded up', async (page) => {
  await connectTo(page, button(page, 'Connect to a server'), solo, 'First');
  await visit(page, 'connections');
  await connectTo(page, button(page, 'New connection'), rs, 'Second');
  await button(page, 'More for First').click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit this connection' });
  await edit.getByLabel('Group (optional)').fill('Client A');
  await button(edit, 'Save').click();
  await edit.waitFor({ state: 'hidden' });
  await button(part(page, 'Client A'), 'Open First').waitFor();
  assert.equal(await button(part(page, 'Client A'), 'Open Second').count(), 0);
  await waitFor(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'More for First'), 'the focus to follow the server to its group', 3000);

  await button(page, 'Rename the group Client A').click();
  const rename = page.getByRole('dialog', { name: 'Rename this group' });
  await rename.getByLabel('Name').fill('Client B');
  await button(rename, 'Save').click();
  const group = part(page, 'Client B');
  await button(group, 'Open First').waitFor();

  for (const name of ['Rows', 'Tiles', 'Details']) {
    await page.getByRole('radio', { name }).click();
    const server = group.getByRole('button', { name: /First/ }).first();
    await server.waitFor();
    await group.getByRole('button', { name: /^Client B/ }).click();
    await server.waitFor({ state: 'hidden' });
    if (name === 'Rows') { await page.reload(); await group.waitFor(); assert.equal(await server.count(), 0, 'it stays folded up'); }
    await group.getByRole('button', { name: /^Client B/ }).click();
  }

  // Everywhere else a server is picked, it's under the same name.
  await visit(page, 'home');
  await button(part(page, 'Client B'), 'Open First').waitFor();
  assert.equal(await button(page, 'Rename the group Client B').count(), 0);
  await visit(page, 'health');
  await page.getByRole('button', { name: /^First.*Client B/ }).waitFor();
  await visit(page, 'connections');
  await page.getByRole('radio', { name: 'Rows' }).click();
  await button(page, 'More for First').click();
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await page.getByText('2 saved, 1 connected').waitFor();
  await visit(page, 'explore');
  await button(page, 'Switch connection').click();
  await page.getByRole('group').filter({ hasText: 'Client B' }).getByRole('menuitem', { name: /^First/ }).waitFor();
  await page.keyboard.press('Escape');
  await visit(page, 'move');
  await button(part(page, 'Client B').first(), 'Connect to First').waitFor();
});

inBrowser('a right-click offers what can be done with what\'s under it', async (page) => {
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copy = text; }; });
  const copy = () => page.evaluate(() => window.copy);
  const item = (name) => page.getByRole('menu').getByRole('menuitem', { name, exact: true });
  const rightClick = (on) => on.click({ button: 'right' });
  await solo.client.db('clicks').collection('old').insertOne({});
  await solo.client.db('clicks').collection('orders').insertMany([{ _id: 'one', city: 'Pune' }, { _id: 'two', city: 'Oslo' }]);
  await connectTo(page, button(page, 'Connect to a server'), solo, 'First');

  // A server, wherever it's listed.
  await rightClick(part(page, 'Connections').getByText('First', { exact: true }));
  await item('Edit').click();
  const edit = page.getByRole('dialog', { name: 'Edit this connection' });
  await edit.waitFor();
  assert.equal(await page.getByRole('menu').count(), 0);
  await button(edit, 'Go back').click();
  await edit.waitFor({ state: 'hidden' });

  // Any other row offers what its buttons do.
  await visit(page, 'backup');
  await rightClick(page.getByRole('listitem').filter({ hasText: 'clicks' }));
  await item('Back up').waitFor();
  await page.keyboard.press('Escape');
  await visit(page, 'connections');

  // The list in Explore. Nothing that changes data is there until that's allowed.
  await button(page, 'Open First').click();
  const list = page.getByRole('navigation', { name: 'Databases and collections' });
  await rightClick(list.getByRole('button', { name: /^clicks/ }));
  await item('Copy name').waitFor();
  assert.equal(await item('Delete database').count(), 0);
  assert.equal(await item('New collection').count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  await list.getByRole('button', { name: /^clicks/ }).click();
  await rightClick(list.getByRole('button', { name: /^orders/ }));
  await item('Indexes').click();
  await page.getByRole('tab', { name: 'Indexes', selected: true }).waitFor();
  await rightClick(list.getByRole('button', { name: /^orders/ }));
  await item('Documents').click(); // It's the open one already, and only its tab changes.
  await page.getByRole('tab', { name: 'Documents', selected: true }).waitFor();

  // Documents, as a table and as a list.
  await page.getByRole('radio', { name: 'Table' }).click();
  await rightClick(page.getByRole('cell', { name: 'Pune' }));
  await item('Copy value').click();
  await waitFor(async () => await copy() === 'Pune', 'the value to be copied', 3000);
  await page.getByRole('radio', { name: 'List' }).click();
  const one = page.getByRole('article', { name: 'Document one' });
  await rightClick(one);
  await item('Copy').waitFor();
  assert.equal(await item('Delete').count(), 0);
  // Pressing somewhere else moves the menu there, in one go.
  await rightClick(page.getByRole('article', { name: 'Document two' }).getByText('Oslo'));
  await item('Copy').click();
  await waitFor(async () => /"city":\s*"Oslo"/.test(await copy()), 'the other document to be copied', 3000);
  await page.getByRole('switch', { name: 'Allow changes' }).click();
  await button(page, 'Delete document one').waitFor();
  await rightClick(one);
  await item('Delete').click();
  await button(page.getByRole('alertdialog'), 'Go back').click();
  await one.waitFor();

  // Deleting another collection leaves this one open.
  await rightClick(list.getByRole('button', { name: /^old/ }));
  await item('Delete collection').click();
  await page.getByLabel('Type "old" to confirm').fill('old');
  await button(page.getByRole('dialog', { name: 'Delete old?' }), 'Delete collection').click();
  await list.getByRole('button', { name: /^old/ }).waitFor({ state: 'detached' });
  await one.waitFor();

  await rightClick(list.getByRole('button', { name: /^orders/ }));
  await item('Delete collection').click();
  const remove = page.getByRole('dialog', { name: 'Delete orders?' });
  assert.equal(await button(remove, 'Delete collection').isDisabled(), true, 'its name has to be typed here too');
  await remove.getByLabel('Type "orders" to confirm').fill('orders');
  await button(remove, 'Delete collection').click();
  await page.getByText('Collection deleted').first().waitFor();
  assert.equal(await solo.client.db('clicks').collection('orders').countDocuments(), 0);

  // The browser's own menu stays where it's needed.
  const kept = () => page.evaluate(() => new Promise((r) => { window.addEventListener('contextmenu', (e) => setTimeout(() => r(!e.defaultPrevented)), { once: true, capture: true }); }));
  const text = page.getByRole('searchbox', { name: 'Find a collection' });
  const own = kept();
  await rightClick(text);
  assert.equal(await own, true, 'text boxes keep paste');
  assert.equal(await page.getByRole('menu').count(), 0);
});
