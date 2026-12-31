// Opens the built interface in a real browser, with a server of its own behind it. Run "npm run ui:build" first after changing ui/.
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { tempDir } from './harness.js';

// Backups go next to the app otherwise. It's read once, while the app loads, so it has to be set before that.
const home = tempDir();
process.env.MONGOMAN_HOME = home;
const { createApp } = await import('../../src/app.js');

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.BROWSER || undefined }); });
after(async () => { await browser?.close(); fs.rmSync(home, { recursive: true, force: true }); });

/** Stands in for the Windows clipboard, so testing never touches the real one, and it works the same everywhere. */
export const copied = { can: true, seconds: 60, text: '', async copy(text) { this.text = text; }, async clear() { this.text = ''; } };

/** A test with a page that's open on Home. Anything that goes wrong inside the page fails it, also when nothing on screen shows it. A test that causes that itself empties `wrong`. */
export const inBrowser = (name, run, { width = 1366, height = 768, key } = {}) => test(name, async () => {
  const dataDir = tempDir();
  const { server, shutdown } = createApp({ dataDir, key, clipboard: copied });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(20000);
  const page = await context.newPage();
  const wrong = [];
  page.on('pageerror', (err) => wrong.push(err.stack ?? String(err)));
  // The browser itself notes every refused request, and some tests ask for one.
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) wrong.push(m.text()); });
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await run(page, wrong);
    if (wrong.length) throw new Error(`Something went wrong in the page:\n${wrong.join('\n')}`);
  } catch (err) {
    if (process.env.BROWSER_PICTURES) {
      fs.mkdirSync(process.env.BROWSER_PICTURES, { recursive: true });
      await page.screenshot({ path: path.join(process.env.BROWSER_PICTURES, `${name.replace(/[^\w]+/g, '-')}.png`) }).catch(() => {});
    }
    throw err;
  } finally {
    await context.close();
    await shutdown();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

export const button = (within, name) => within.getByRole('button', { name, exact: true });
export const part = (page, name) => page.getByRole('region', { name, exact: true });
/** Opens a page through its address, the way a link in the menu does, and waits until it's drawn. */
export const visit = (page, route) => page.evaluate(async (hash) => {
  if (window.location.hash !== hash) await new Promise((r) => { window.addEventListener('hashchange', r, { once: true }); window.location.hash = hash; });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}, `#/${route}`);

/** Fills in the form for a new connection. `opener` is the button that opens it. */
export async function connectTo(page, opener, server, name) {
  await opener.click();
  const form = page.getByRole('dialog', { name: 'New connection' });
  await form.getByRole('radio', { name: 'This computer' }).click();
  await form.getByLabel('Port', { exact: true }).fill(String(server.port));
  await form.getByLabel('Server name or IP').fill('127.0.0.1');
  if (name) await form.getByLabel('Save it as (optional)').fill(name);
  await button(form, 'Connect').click();
  await form.waitFor({ state: 'hidden' });
}
