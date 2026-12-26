import assert from 'node:assert/strict';
import { button, connectTo, inBrowser, part, visit } from '../helpers/browser.js';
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
  await button(page, 'Disconnect Shop test server').click();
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
