// Runs the app and stays behind it. When the app asks for an update, this puts the new version in place and starts
// that. If the new version doesn't come up, the old one is put back. start.js uses it, and so does the Windows app.
// It runs while files are being replaced, so it only uses what comes with Node.js and loads everything at the start.
import { install, settle, undo, UPDATE, writeResult } from './install.js';

const LIMIT = 60_000; // How long a new version may take to start.

/**
 * `start(env)` starts src/server.js with a way to send messages, and returns that process. The answer comes once the app
 * is closed for good: `code` is how it closed, and `ready` whether it ever worked.
 */
export async function supervise({ root, start, say = () => {}, limit = Number(process.env.MONGOMAN_TEST_LIMIT) || LIMIT, onReady = () => {}, onUpdate = () => {} }) {
  /** Runs the app until it closes. A new version has to say in time that it works, or it's stopped. */
  const run = (env, trial) => new Promise((done) => {
    let ready = false;
    let slow = false;
    const child = start(env);
    const timer = trial && setTimeout(() => { slow = true; child.kill('SIGKILL'); }, limit);
    child.on('message', (m) => {
      if (m !== 'ready' || ready || slow) return;
      ready = true;
      clearTimeout(timer);
      if (trial) { settle(root); writeResult(root, { ok: true }); }
      onReady();
    });
    child.on('error', (err) => { clearTimeout(timer); done({ ready, slow, code: 1, err }); });
    child.on('exit', (code) => { clearTimeout(timer); done({ ready, slow, code: code ?? 1 }); });
  });

  // The power may have gone during an update. The new version hadn't proven itself yet, so the old one comes back.
  if (await undo(root)) { writeResult(root, { ok: false, reason: 'The computer or the app was closed before the update was done.' }); say('The last update wasn\'t finished, so the version from before is back.'); }

  let env = {};
  let trial = false;
  for (;;) {
    const { ready, slow, code } = await run(env, trial);
    if (trial && !ready) {
      say('The new version didn\'t start. Going back to the version from before.');
      // If even this fails, starting the app again finishes it.
      try { await undo(root); } catch (err) { say(`That didn't work yet: ${err.message}. Close MongoMan, then start it again.`); return { code: 1, ready: false }; }
      writeResult(root, { ok: false, reason: slow ? 'It took too long to start.' : 'It closed while starting.' });
      trial = false;
      continue;
    }
    if (code !== UPDATE) return { code, ready };
    onUpdate();
    env = { NO_OPEN: '1' }; // The page that's already open finds the new version by itself.
    say('Installing the new version. This only takes a moment.');
    try { await install(root); trial = true; } catch (err) {
      trial = false;
      writeResult(root, { ok: false, reason: ['EPERM', 'EBUSY', 'EACCES'].includes(err.code) ? 'Another program is using the files in the MongoMan folder. Close it, then try again.' : err.message });
      say('The new version couldn\'t be put in place, so the version from before is still here.');
    }
  }
}
