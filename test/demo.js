// Opens the app next to two throwaway servers filled with a made-up shop. Nothing here touches real databases,
// and nobody in it exists.
import { tempDir, startMongod } from './helpers/harness.js';

const [from, to] = await Promise.all([startMongod({ replSet: 'old' }), startMongod({ replSet: 'new' })]);
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
// Always the same "random" numbers, so the data looks the same every time.
let seed = 7;
const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
const upTo = (n) => Math.floor(random() * n);
const pick = (list) => list[upTo(list.length)];
/** Days before today, at some moment of the day. */
const ago = (days) => new Date(Date.now() - (days * 24 + random() * 24) * 3600_000);

const FIRST = ['Asha', 'Ravi', 'Zoe', 'Mateo', 'Ingrid', 'Kofi', 'Mei', 'Omar', 'Lucia', 'Tomasz', 'Priya', 'Noah', 'Amara', 'Yuki', 'Elif', 'Hugo', 'Nadia', 'Samir', 'Freya', 'Diego'];
const LAST = ['Mehta', 'Dias', 'Lindqvist', 'Okafor', 'Tanaka', 'Rossi', 'Novak', 'Haddad', 'Moreau', 'Kaur', 'Silva', 'Berg', 'Osei', 'Yilmaz', 'Walsh', 'Iyer', 'Costa', 'Petrov', 'Lund', 'Nair'];
const CITIES = [['Pune', 'IN'], ['Rajkot', 'IN'], ['Lisbon', 'PT'], ['Oslo', 'NO'], ['Osaka', 'JP'], ['Accra', 'GH'], ['Lyon', 'FR'], ['Toronto', 'CA'], ['Izmir', 'TR'], ['Cork', 'IE']];
const STREETS = ['Market Street', 'Harbour Road', 'Station Lane', 'Garden Row', 'Mill Street', 'Hill Avenue'];
const PRODUCTS = [
  ['Oak desk lamp', 'Lighting', 64], ['Linen notebook', 'Paper', 14.5], ['Enamel mug', 'Kitchen', 12], ['Wool throw', 'Home', 79], ['Brass pen', 'Paper', 32], ['Stoneware bowl', 'Kitchen', 18.5],
  ['Canvas tote', 'Bags', 22], ['Beeswax candle', 'Home', 16], ['Walnut tray', 'Kitchen', 41], ['Paper lantern', 'Lighting', 27], ['Leather sleeve', 'Bags', 58], ['Wall calendar', 'Paper', 19],
  ['Cork coasters', 'Kitchen', 9.5], ['Cotton apron', 'Kitchen', 34], ['Reading light', 'Lighting', 38], ['Weekend bag', 'Bags', 119], ['Sketch pad', 'Paper', 11], ['Glass carafe', 'Kitchen', 29],
].map(([name, category, price], i) => ({ sku: `${category.slice(0, 2).toUpperCase()}-${101 + i}`, name, category, price, stock: upTo(240), rating: Math.round((3.6 + random() * 1.4) * 10) / 10 }));

const customer = (i) => {
  const [first, last] = [pick(FIRST), pick(LAST)];
  const [city, country] = pick(CITIES);
  return { name: `${first} ${last}`, email: `${first}.${last}.${i}@example.com`.toLowerCase(), city, joined: ago(1 + upTo(900)), address: { street: `${1 + upTo(180)} ${pick(STREETS)}`, country }, tags: i % 4 ? ['newsletter'] : ['newsletter', 'vip'], ...(i % 5 ? {} : { phone: `555-01${String(upTo(100)).padStart(2, '0')}` }) };
};
const order = (number, days) => {
  const items = many(1 + upTo(3), () => { const p = pick(PRODUCTS); return { sku: p.sku, name: p.name, quantity: 1 + upTo(3), price: p.price }; });
  return { number, customer: `${pick(FIRST)} ${pick(LAST)}`, city: pick(CITIES)[0], status: days < 3 ? pick(['open', 'open', 'packed']) : pick(['sent', 'sent', 'delivered', 'delivered', 'delivered', 'returned', 'open']), total: Math.round(items.reduce((n, i) => n + i.quantity * i.price, 0) * 100) / 100, placed: ago(days), items };
};
const REVIEWS = ['Exactly as pictured.', 'Lovely quality, would buy again.', 'Arrived quickly and well packed.', 'Smaller than I expected, but nice.', 'A great present.', 'The colour is even better in person.'];
const POSTS = ['How we choose our makers', 'Five ways to use a walnut tray', 'Behind the scenes: packing day', 'Caring for wool at home', 'A new colour for the enamel mug', 'What fits in the weekend bag'];

const shop = from.client.db('shop');
await Promise.all([
  shop.collection('products').insertMany(PRODUCTS),
  shop.collection('customers').insertMany(many(12000, customer)),
  shop.collection('orders').insertMany(many(30000, (i) => order(10001 + i, Math.floor((30000 - i) / 60)))),
  shop.collection('reviews').insertMany(many(4200, () => ({ product: pick(PRODUCTS).name, stars: pick([3, 4, 4, 5, 5, 5]), text: pick(REVIEWS), by: pick(FIRST), written: ago(upTo(500)) }))),
  from.client.db('blog').collection('posts').insertMany(many(48, (i) => ({ title: POSTS[i % POSTS.length], author: pick(FIRST), published: ago(i * 9), views: 200 + upTo(9000) }))),
  from.client.db('blog').collection('comments').insertMany(many(900, () => ({ post: pick(POSTS), by: pick(FIRST), text: pick(REVIEWS), written: ago(upTo(400)) }))),
  from.client.db('warehouse').collection('movements').insertMany(many(8000, () => ({ sku: pick(PRODUCTS).sku, change: upTo(60) - 25, shelf: `${pick(['A', 'B', 'C'])}${1 + upTo(30)}`, at: ago(upTo(200)) }))),
  to.client.db('blog').collection('posts').insertOne({ title: 'Already here' }),
]);
await shop.collection('customers').createIndex({ email: 1 }, { unique: true });
await shop.collection('orders').createIndex({ status: 1, placed: -1 });
await shop.collection('orders').createIndex({ number: 1 }, { unique: true });
await shop.createCollection('open_orders', { viewOn: 'orders', pipeline: [{ $match: { status: 'open' } }] });

// Users with sample passwords, for trying out Users and roles.
await shop.command({ createRole: 'orderClerk', privileges: [{ resource: { db: 'shop', collection: 'orders' }, actions: ['find', 'update'] }], roles: [] });
const users = [['admin', 'shop-website', [{ role: 'readWrite', db: 'shop' }]], ['admin', 'reports', [{ role: 'read', db: 'shop' }, { role: 'read', db: 'blog' }]], ['shop', 'packing-desk', ['orderClerk']], ['admin', 'admin', ['root']]];
for (const [db, user, roles] of users) await from.client.db(db).command({ createUser: user, pwd: `sample-${user}`, roles });
await to.client.db('admin').command({ createUser: 'reports', pwd: 'sample-reports', roles: [{ role: 'read', db: 'blog' }] });

// The shop stays open, so live sync has something to do.
let number = 40001;
const writer = setInterval(() => shop.collection('orders').insertOne(order(number++, 0)).catch(() => {}), 500);
console.log(`\n  Copy from: localhost, port ${from.port}, replica set "old"\n  Copy to:   localhost, port ${to.port}, replica set "new"`);
process.env.MONGOMAN_DATA ??= tempDir();
process.on('exit', () => clearInterval(writer));
await import('../src/server.js');
