import assert from 'node:assert/strict';
import { button, connectTo, inBrowser, visit } from '../helpers/browser.js';
import { solo } from '../helpers/setup.js';

const orders = Array.from({ length: 200 }, (_, i) => ({ _id: i, total: i }));
const people = [{ _id: 1, name: 'Asha' }, { _id: 2, name: 'Mateo' }];
const all = (db, name) => solo.client.db(db).collection(name).find().sort({ _id: 1 }).toArray();
const heading = (page, name) => page.getByRole('heading', { name, level: 1 }).waitFor();

/** Fills a database, backs it up with the button on the page, and goes on to Restore. */
async function backedUp(page) {
  await solo.client.db('shop').collection('orders').insertMany(orders);
  await solo.client.db('shop').collection('orders').createIndex({ total: 1 });
  await solo.client.db('shop').collection('people').insertMany(people);
  await visit(page, 'backup');
  await connectTo(page, button(page, 'New connection'), solo);
  await button(page, 'Back up shop').click();
  await heading(page, 'Your backup is ready');
  await button(page, 'Make another backup').click();
  await page.getByRole('radio', { name: 'Your backups' }).click();
  await page.getByRole('button', { name: /^Restore shop/ }).first().click();
  await heading(page, 'Restore a backup');
  await page.getByRole('checkbox', { name: /^shop/ }).waitFor();
}

inBrowser('a deleted database comes back from a backup', async (page) => {
  await backedUp(page);
  await solo.client.db('shop').dropDatabase();
  await button(page, 'Restore this backup').click();
  await heading(page, 'Your data is back');
  assert.deepEqual(await all('shop', 'orders'), orders);
  assert.deepEqual(await all('shop', 'people'), people);
  assert.ok((await solo.client.db('shop').collection('orders').indexes()).some((i) => i.key.total === 1), 'indexes come back too');
});

inBrowser('one collection is restored under another name, next to the original', async (page) => {
  await backedUp(page);
  await solo.client.db('shop').collection('people').updateOne({ _id: 1 }, { $set: { name: 'Zoe' } });
  await page.getByRole('checkbox', { name: 'orders', exact: true }).click();
  await page.getByLabel('Restore as').fill('shop_before');
  await button(page, 'Restore 1 collection').click();
  await heading(page, 'Your data is back');
  assert.deepEqual(await all('shop_before', 'people'), people);
  assert.deepEqual(await all('shop_before', 'orders'), [], 'what was unticked is left out');
  assert.equal((await all('shop', 'people'))[0].name, 'Zoe', 'the original isn\'t touched');
});
