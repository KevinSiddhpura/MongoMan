// Makes the Windows app: a folder with MongoMan.exe that needs nothing else, and a .zip of it for a release.
// Run "npm ci --omit=dev" and "npm run desktop:install" first. It works on Windows only, because Windows makes the .zip.
import { packager } from '@electron/packager';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PARTS } from '../src/update/install.js';

const root = path.join(import.meta.dirname, '..');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const { version, desktop, engines } = read(path.join(root, 'package.json'));
const electron = read(path.join(import.meta.dirname, 'node_modules', 'electron', 'package.json')).version;
const stop = (text) => { console.error(text); process.exit(1); };
const shell = Number(/^const SHELL = (\d+);$/m.exec(fs.readFileSync(path.join(import.meta.dirname, 'main.js'), 'utf8'))?.[1]);
if (process.platform !== 'win32') stop('The Windows app can only be packed on Windows.');
if (!(shell >= desktop)) stop(`desktop/main.js is number ${shell}, but package.json asks for ${desktop}. It can't ask for a newer one than this.`);

const out = path.resolve(process.argv[2] ?? path.join(root, 'release'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mongoman-pack-'));
try {
  // The part around the server. It has its own copy of what installs updates, because those replace the other one.
  const source = path.join(temp, 'shell');
  for (const name of ['desktop/main.js', 'desktop/icon.ico', 'src/update/install.js', 'src/update/supervise.js']) fs.cpSync(path.join(root, name), path.join(source, name));
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'mongoman', productName: 'MongoMan', version, type: 'module', main: 'desktop/main.js' }, null, 2));
  const [made] = await packager({
    dir: source, out: temp, name: 'MongoMan', platform: 'win32', arch: 'x64', electronVersion: electron, icon: path.join(import.meta.dirname, 'icon.ico'), asar: false, prune: false, quiet: true,
    appVersion: version, appCopyright: 'MIT License', win32metadata: { CompanyName: 'Kevin Siddhpura', FileDescription: 'MongoMan', ProductName: 'MongoMan', InternalName: 'MongoMan', OriginalFilename: 'MongoMan.exe' },
  });
  // The app is in English, so the other languages of the browser engine only take up space.
  for (const name of fs.readdirSync(path.join(made, 'locales'))) if (name !== 'en-US.pak') fs.rmSync(path.join(made, 'locales', name));
  // The server and the page, which updates replace. The start files for a console aren't needed here.
  for (const name of PARTS.filter((n) => !['docs', 'windows.cmd', 'linux.command'].includes(n))) fs.cpSync(path.join(root, name), path.join(made, 'app', name), { recursive: true });

  const folder = path.join(out, 'MongoMan');
  for (const name of ['data', 'backups', path.join('app', 'data'), path.join('app', 'backups')]) {
    if (fs.existsSync(path.join(made, name))) stop(`Somebody's own files must never be packed: ${name}`);
    // A folder that was tried out may hold somebody's own things by now.
    if (fs.existsSync(path.join(folder, name))) stop(`${path.join(folder, name)} exists, so that folder has been used. Move it somewhere else first.`);
  }
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(made, folder, { recursive: true });

  const file = path.join(out, `MongoMan-${version}-windows.zip`);
  fs.rmSync(file, { force: true });
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  if (spawnSync(tar, ['-a', '-c', '-f', file, '-C', out, 'MongoMan'], { stdio: 'inherit' }).status !== 0) stop('The .zip couldn\'t be made.');
  console.log(`${file}\n${(fs.statSync(file).size / 1e6).toFixed(1)} MB, sha256 ${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}\nElectron ${electron}, and the server needs Node.js ${engines.node}`);
} finally { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
