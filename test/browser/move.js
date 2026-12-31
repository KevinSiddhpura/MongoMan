import assert from 'node:assert/strict';
import fs from 'node:fs';
import { button, connectTo, inBrowser, part, visit } from '../helpers/browser.js';
import { dst, rs } from '../helpers/setup.js';

const orders = Array.from({ length: 300 }, (_, i) => ({ _id: i, total: i * 2 }));
/** Connects both sides and goes as far as choosing what to copy. */
async function prepare(page) {
  await visit(page, 'move');
  await connectTo(page, button(part(page, 'Copy from'), 'New connection'), rs);
  await connectTo(page, button(part(page, 'Copy to'), 'New connection'), dst);
  await button(page, 'Next: check both servers').click();
  await button(page, 'Next: choose what to copy').click();
}
/** How high up something is in the part of each server. */
const heights = (page, find) => Promise.all(['Copy from', 'Copy to'].map(async (name) => (await find(part(page, name)).boundingBox()).y));
const both = (page) => page.getByRole('heading', { name: 'Both sides match', level: 1 }).waitFor();

inBrowser('a database is moved under another name, and compared', async (page) => {
  const shop = rs.client.db('shop');
  await shop.collection('orders').insertMany(orders);
  await shop.collection('orders').createIndex({ total: 1 });
  await rs.client.db('blog').collection('posts').insertOne({ title: 'Hello' });
  await dst.client.db('shop').collection('orders').insertOne({ mine: true });
  await prepare(page);

  await page.getByRole('checkbox', { name: /^blog/ }).click();
  await page.getByLabel('Name on target').first().waitFor();
  const names = page.getByLabel('Name on target');
  for (let i = 0; i < await names.count(); i++) if (await names.nth(i).inputValue() === 'shop') await names.nth(i).fill('shop_new');
  await button(page, 'Review the move').click();
  const review = page.getByRole('dialog', { name: 'Review the move' });
  await review.getByText('shop.orders becomes shop_new.orders').waitFor();
  assert.equal(await dst.client.db('shop_new').collection('orders').countDocuments(), 0, 'nothing is copied before it\'s confirmed');
  await button(review, 'Start copying').click();
  await both(page);
  const [report] = await Promise.all([page.waitForEvent('download'), button(page, 'Download the report as CSV').click()]);
  assert.equal(report.suggestedFilename(), 'migration-report.csv');
  assert.match(fs.readFileSync(await report.path(), 'utf8'), /Match/);

  const moved = dst.client.db('shop_new').collection('orders');
  assert.deepEqual(await moved.find().sort({ _id: 1 }).toArray(), orders);
  assert.ok((await moved.indexes()).some((i) => i.key.total === 1), 'indexes come along');
  assert.equal(await dst.client.db('shop').collection('orders').countDocuments(), 1, 'what was there is left alone');
  assert.equal(await dst.client.db('blog').collection('posts').countDocuments(), 0, 'what was unticked stays behind');
  await visit(page, 'history');
  await part(page, 'Moves').getByText(/Finished|Open now/).first().waitFor();
});

inBrowser('a collection on the target is only replaced after typing "replace"', async (page) => {
  await rs.client.db('shop').collection('orders').insertMany(orders);
  await dst.client.db('shop').collection('orders').insertOne({ mine: true });
  await prepare(page);
  await page.getByRole('radio', { name: 'Replace it' }).click();
  await button(page, 'Review the move').click();
  const review = page.getByRole('dialog', { name: 'Review the move' });
  const start = button(review, 'Delete those and start copying');
  assert.equal(await start.isDisabled(), true);
  assert.equal(await dst.client.db('shop').collection('orders').countDocuments({ mine: true }), 1);
  await review.getByLabel('Type "replace" to confirm').fill('replace');
  await start.click();
  await both(page);
  assert.deepEqual(await dst.client.db('shop').collection('orders').find().sort({ _id: 1 }).toArray(), orders);
});

inBrowser('both servers line up when only one of them is saved', async (page) => {
  await visit(page, 'move');
  await connectTo(page, button(part(page, 'Copy from'), 'New connection'), rs);
  await connectTo(page, button(part(page, 'Copy to'), 'New connection'), dst, 'New server');
  await part(page, 'Copy from').getByText('Not saved', { exact: true }).waitFor();
  for (const find of [(side) => side.getByText('Connected', { exact: true }), (side) => button(side, 'Use a different server')]) {
    const [from, to] = await heights(page, find);
    assert.equal(from, to);
  }
});
