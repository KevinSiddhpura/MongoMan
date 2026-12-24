// A pretend GitHub on this computer, for testing updates.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { after } from 'node:test';

/** Things to stop once the tests in a file are done. */
export const running = new Set();
after(() => { for (const stop of running) stop(); });

/** Pretends to be GitHub. */
export async function release(version, packed, { digest = createHash('sha256').update(packed).digest('hex'), hold = null } = {}) {
  const asked = [];
  const server = http.createServer(async (req, res) => {
    asked.push(req);
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/latest') return res.end(JSON.stringify({ tag_name: `v${version}`, html_url: 'https://example.com', assets: [{ name: `MongoMan-${version}.tar.gz`, size: packed.length, digest: digest && `sha256:${digest}`, browser_download_url: `${base}/download/app.tar.gz` }] }));
    if (req.url !== '/download/app.tar.gz') { res.statusCode = 404; return res.end(); }
    if (hold) { res.write(packed.subarray(0, 10)); await hold; return res.end(packed.subarray(10)); }
    return res.end(packed);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  running.add(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, asked, feed: `${base}/latest`, files: `${base}/` };
}
export const text = (name, body) => ({ name, body: Buffer.from(body) });
