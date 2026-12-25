// News that has to reach somebody without a page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { Notices } from '../src/notices.js';
import { tempDir } from './helpers/harness.js';

test('news goes to the Windows app and stays in the list, but not for ever', () => {
  const sent = [];
  const n = new Notices((x) => sent.push(x));
  for (let i = 0; i < 25; i++) n.add({ title: `News ${i}`, text: 'More about it' });
  assert.equal(sent.length, 25);
  assert.deepEqual(sent[0], { title: 'News 0', text: 'More about it' });
  const { native, list } = n.view();
  assert.equal(native, true);
  assert.deepEqual([list.length, list[0].title, list.at(-1).title], [20, 'News 5', 'News 24']);
  assert.equal(new Set(list.map((x) => x.id)).size, 20);
});

test('a window that is just closing doesn\'t break anything', () => {
  const n = new Notices(() => { throw new Error('ERR_IPC_CHANNEL_CLOSED'); });
  n.add({ title: 'Still kept' });
  assert.equal(n.view().list.length, 1);
});

test('the page is told who shows the news', async () => {
  for (const notify of [null, () => {}]) {
    const { server, shutdown } = createApp({ dataDir: tempDir(), notify });
    await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
    try {
      const state = await (await fetch(`http://127.0.0.1:${server.address().port}/api/state`, { headers: { 'x-mongoman': '1' } })).json();
      assert.deepEqual(state.notices, { native: Boolean(notify), list: [] });
    } finally { await shutdown(); server.closeAllConnections(); server.close(); }
  }
});
