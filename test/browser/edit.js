import assert from 'node:assert/strict';
import { button, connectTo, inBrowser } from '../helpers/browser.js';
import { solo } from '../helpers/setup.js';

const cups = () => solo.client.db('shop').collection('cups');
/** Opens the collection these tests change, with changes allowed. */
async function openCups(page) {
  await connectTo(page, button(page, 'Connect to a server'), solo, 'Shop');
  await button(page, 'Open Shop').click();
  const list = page.getByRole('navigation', { name: 'Databases and collections' });
  await list.getByRole('button', { name: /^shop/ }).click();
  await list.getByRole('button', { name: /^cups/ }).click();
  await page.getByRole('article', { name: 'Document blue' }).waitFor();
}
const allow = async (page) => { await page.getByRole('switch', { name: 'Allow changes' }).click(); await button(page, 'Edit document blue').waitFor(); };
/** Opens a document and types something else in it. */
async function type(page, change) {
  await button(page, 'Edit document blue').click();
  const editor = page.getByRole('dialog', { name: 'Edit document' });
  const box = editor.getByLabel('Document', { exact: true });
  await box.fill(JSON.stringify({ ...JSON.parse(await box.inputValue()), ...change }, null, 2));
  return editor;
}

inBrowser('a document is edited once changes are allowed, and the edit can be undone', async (page) => {
  await cups().insertMany([{ _id: 'blue', price: 12, sizes: ['small'] }, { _id: 'red', price: 15 }]);
  await openCups(page);
  assert.equal(await button(page, 'Edit document blue').count(), 0, 'nothing can be changed at first');
  await allow(page);

  const editor = await type(page, { price: 14, note: 'New glaze' });
  await button(editor, 'Save').click();
  await editor.waitFor({ state: 'hidden' });
  await page.getByRole('article', { name: 'Document blue' }).getByText('New glaze').waitFor();
  assert.deepEqual(await cups().find().sort({ _id: 1 }).toArray(), [{ _id: 'blue', price: 14, sizes: ['small'], note: 'New glaze' }, { _id: 'red', price: 15 }]);

  await button(page, 'Undo the last edit').click();
  await page.getByText('New glaze').waitFor({ state: 'hidden' });
  assert.deepEqual(await cups().findOne({ _id: 'blue' }), { _id: 'blue', price: 12, sizes: ['small'] });
});

inBrowser('an edit is refused when it can\'t be read, or when somebody else was first', async (page) => {
  await cups().insertOne({ _id: 'blue', price: 12 });
  await openCups(page);
  await allow(page);

  const editor = await type(page, { price: 14 });
  const box = editor.getByLabel('Document', { exact: true });
  const good = await box.inputValue();
  await box.fill('{ "_id": "blue", "price": ');
  await button(editor, 'Save').click();
  await editor.getByRole('alert').waitFor();
  assert.equal((await cups().findOne({ _id: 'blue' })).price, 12);

  await cups().updateOne({ _id: 'blue' }, { $set: { price: 99 } });
  await box.fill(good);
  await button(editor, 'Save').click();
  await editor.getByRole('alert').getByText(/changed/i).first().waitFor();
  assert.equal((await cups().findOne({ _id: 'blue' })).price, 99, 'their change is still there');

  await button(editor, 'Go back').click();
  await button(page.getByRole('alertdialog', { name: 'Throw away your changes?' }), 'Throw away').click();
  await editor.waitFor({ state: 'hidden' });
});
