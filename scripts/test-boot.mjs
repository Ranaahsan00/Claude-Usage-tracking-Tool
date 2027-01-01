// When does an automatic update count as good? Starts the packed app in five
// situations side by side (no window opens).     node scripts/test-boot.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
import { sign } from './publish-update.mjs';
const require = createRequire(import.meta.url), asar = require('@electron/asar'), ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-boot-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0; const ok = (c, m) => { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) failed++; };
const pack = async (v) => { const d = path.join(T, 'src-' + v); for (const f of ['src', 'build/icon.png', 'build/tray.png', 'build/trayTemplate.png', 'node_modules/chart.js/dist/chart.umd.min.js', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(d, f), { recursive: true });
  const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'))); p.version = v; fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(p)); const o = path.join(T, v + '.asar'); await asar.createPackage(d, o); return o; };
// when is a quiet moment to install?
{ const src = fs.readFileSync(path.join(ROOT, 'src/main/updater.js'), 'utf8'); const isQuiet = new Function(src.slice(src.indexOf('function isQuiet'), src.indexOf('function quiet()')) + 'return isQuiet;')();
  const now = Date.now(), m = 60e3, q = (o) => isQuiet({ windowOpen: false, idleSec: 0, claudeAt: null, readySince: now, now, ...o });
  ok(q({}), 'quiet: window closed, Claude not used'); ok(!q({ claudeAt: now - m }), 'not while Claude wrote a minute ago'); ok(q({ claudeAt: now - 4 * m }), 'quiet again 3 minutes after Claude stopped');
  ok(!q({ windowOpen: true, idleSec: 20 }), 'not while somebody looks at the window'); ok(q({ windowOpen: true, idleSec: 400 }), 'an open window nobody touched for 5 minutes is fine');
  ok(q({ claudeAt: now - m, readySince: now - 7 * 3600e3 }), 'Claude busy all day: installed after 6 hours anyway'); }
const [A, B] = await Promise.all([pack('1.7.0'), pack('9.0.1')]);
const upd = path.join(T, 'upd'); sign(B, upd); const signed = JSON.parse(fs.readFileSync(path.join(upd, 'latest.json')));
fs.writeFileSync(path.join(T, 'hide.js'), "const{BrowserWindow}=require('electron');BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};");
const serve = async (h) => { const s = http.createServer(h); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return { s, url: 'http://127.0.0.1:' + s.address().port }; };
const files = await serve((q, r) => fs.readFile(path.join(upd, path.basename(q.url.split('?')[0])), (e, b) => { r.writeHead(e ? 404 : 200); r.end(b); }));
const answer = (code) => serve((q, r) => { q.resume(); q.on('end', () => { r.writeHead(code, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ message: 'answer ' + code })); }); });
const [e400, e500] = [await answer(400), await answer(500)], DEAD = 'http://127.0.0.1:9';
const procs = [];
const start = (name, server, updates, tries = 0) => {
  const ud = path.join(T, name), home = path.join(ud, 'claude'), up = path.join(ud, 'updates');
  if (!fs.existsSync(ud)) {
    for (const d of [path.join(home, 'projects'), up]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(ud, 'config.json'), JSON.stringify(server ? { serverUrl: server, publicKey: 'sb_publishable_test', deviceToken: 'raw:' + Buffer.from('x'.repeat(48)).toString('base64'), deviceName: name, oauthLimits: false } : {}));
    fs.copyFileSync(path.join(upd, 'app-9.0.1.asar'), path.join(up, 'app-9.0.1.asar')); fs.writeFileSync(path.join(up, 'active.json'), JSON.stringify({ version: '9.0.1', signed }));
    fs.writeFileSync(path.join(up, 'boot.json'), JSON.stringify({ version: '9.0.1', tries, bad: [] }));
  }
  const env = { ...process.env, CUT_TEST: '1', CUT_UPDATE_URL: updates + '/', CLAUDE_CONFIG_DIR: home, CUT_CLAUDE_LOGS: path.join(ud, 'nologs'), LOCALAPPDATA: ud, APPDATA: ud }; delete env.ELECTRON_RUN_AS_NODE;
  const p = spawn(require('electron'), ['-r', path.join(T, 'hide.js'), A, '--user-data-dir=' + ud, '--hidden'], { env, stdio: 'ignore' }); procs.push(p);
  return { p, boot: () => JSON.parse(fs.readFileSync(path.join(up, 'boot.json'))), has: (f) => fs.existsSync(path.join(up, f)) };
};
const stop = (p) => { try { if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); else p.kill('SIGKILL'); } catch { /* gone */ } };
const until = async (f, s) => { for (let i = 0; i < s * 4; i++) { try { if (f()) return true; } catch { /* not yet */ } await sleep(250); } return false; };
try {
  const untracked = start('untracked', null, files.url, 1), offline = start('offline', DEAD, DEAD, 1), busy = start('busy', e500.url, files.url, 1), refused = start('refused', e400.url, files.url, 2), alone = start('alone', DEAD, files.url, 1);
  const [a, b, c] = await Promise.all([untracked, offline, busy].map((x) => until(() => x.boot().tries === 0, 30)));
  ok(a, 'a computer that is not tracked keeps the update'); ok(b, 'a laptop without internet keeps the update'); ok(c, 'a server in trouble does not count against the update');
  await sleep(4000);
  ok(refused.boot().tries === 3, 'a version whose uploads are refused stays on trial'); ok(alone.boot().tries === 2, 'so does one that reaches the internet but not the server');
  stop(refused.p); await sleep(1000); const again = start('refused', e400.url, files.url);
  ok(await until(() => again.boot().bad.includes('9.0.1') && !again.has('active.json'), 15), 'and is given up at the next start');
} finally {
  for (const p of procs) stop(p); await sleep(800); for (const x of [files, e400, e500]) x.s.close();
  try { fs.rmSync(T, { recursive: true, force: true }); } catch { /* windows still holds a file */ }
}
console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED'); process.exit(failed ? 1 : 0);
