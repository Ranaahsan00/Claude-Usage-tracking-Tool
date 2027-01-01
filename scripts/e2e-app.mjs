// The whole app against a mock server, packed as .asar like an installed copy:
// prompt text, cloud session, own %, automatic update, broken update, forged update.
//   node scripts/e2e-app.mjs        (no window opens)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import { spawn } from 'node:child_process';
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
import { startMock, KEY } from './mock-supabase.mjs'; import { sign } from './publish-update.mjs';
const require = createRequire(import.meta.url), asar = require('@electron/asar'), ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-e2e-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0; const ok = (c, m) => { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) failed++; };
const { db, server, url } = await startMock();
const { AdminClient } = require(path.join(ROOT, 'src/main/api.js')); const admin = new AdminClient({ serverUrl: url, publicKey: KEY }); await admin.signIn('owner@test.local', 'pw');
const dev = await admin.rpc('admin_create_device', { p_name: 'E2E' });
// three packages: 1.7.0, a good 9.0.1 and a 9.0.2 that cannot start
const pack = async (v, broken) => { const d = path.join(T, 'src-' + v); for (const f of ['src', 'build/icon.png', 'build/tray.png', 'build/trayTemplate.png', 'node_modules/chart.js/dist/chart.umd.min.js', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(d, f), { recursive: true });
  const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'))); p.version = v; fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(p)); if (broken) fs.writeFileSync(path.join(d, 'src/main/main.js'), 'throw new Error("broken build")'); const o = path.join(T, v + '.asar'); await asar.createPackage(d, o); return o; };
const [A, B, C] = await Promise.all([pack('1.7.0'), pack('9.0.1'), pack('9.0.2', true)]);
const upd = path.join(T, 'upd'); fs.mkdirSync(upd);
const us = http.createServer((q, r) => fs.readFile(path.join(upd, path.basename(q.url.split('?')[0])), (e, b) => { r.writeHead(e ? 404 : 200); r.end(b); })); await new Promise((r) => us.listen(0, '127.0.0.1', r));
// a small fake Claude installation
const home = path.join(T, 'claude'), logs = path.join(T, 'logs'), ud = path.join(T, 'ud'); for (const d of [path.join(home, 'projects/x'), logs, ud]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'acc-e2e', organizationUuid: '11111111-2222-3333-4444-555555555555', emailAddress: 'e2e@x.test', organizationRateLimitTier: 'default_claude_max_20x' } }));
const tx = path.join(home, 'projects/x/s1.jsonl'), say = (id, text, t = Date.now()) => fs.appendFileSync(tx, JSON.stringify({ type: 'user', uuid: id, sessionId: 's1', timestamp: new Date(t).toISOString(), entrypoint: 'cli', message: { content: text } }) + '\n' + JSON.stringify({ type: 'assistant', uuid: id + 'a', sessionId: 's1', timestamp: new Date(t + 900).toISOString(), cwd: '/w/shop', message: { id: 'msg' + id, model: 'claude-opus-5-6', usage: { input_tokens: 5, output_tokens: 1000, cache_creation_input_tokens: 800, cache_read_input_tokens: 9000, cache_creation: { ephemeral_5m_input_tokens: 800 } } } }) + '\n');
say('old', 'written before the notice', Date.now() - 36e5);
const z = (n) => String(n).padStart(2, '0'), lt = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`; };
const log = (ms, l) => fs.appendFileSync(path.join(logs, 'main.log'), `${lt(ms)} [info] ${l}\n`);
log(Date.now() - 40 * 60e3, 'starting the application, version x.y.z and some more words'); log(Date.now() - 31 * 60e3, '[oauth-v2] lookup orgId=11111111-2222-3333-4444-555555555555 cacheKey=…');
log(Date.now() - 30 * 60e3, '[CCD] LocalSessions.setFocusedSession: sessionId=session_01E2Eabcdefghijk'); log(Date.now() - 20 * 60e3, 'still here'); log(Date.now() - 12 * 60e3, '[CCD] LocalSessions.setFocusedSession: sessionId=null');
fs.writeFileSync(path.join(ud, 'config.json'), JSON.stringify({ serverUrl: url, publicKey: KEY, deviceToken: 'raw:' + Buffer.from(dev.token).toString('base64'), deviceName: 'E2E', oauthLimits: false }));
const env = { ...process.env, CUT_TEST: '1', CUT_UPDATE_URL: `http://127.0.0.1:${us.address().port}/`, CLAUDE_CONFIG_DIR: home, CUT_CLAUDE_LOGS: logs, LOCALAPPDATA: T, APPDATA: T }; delete env.ELECTRON_RUN_AS_NODE;
const p = spawn(require('electron'), [A, '--user-data-dir=' + ud, '--hidden'], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
const q = async (sql, a = []) => (await db.query(sql, a)).rows[0]; const until = async (f, s = 25) => { for (let i = 0; i < s * 4; i++) { try { if (await f()) return true; } catch { /* not yet */ } await sleep(250); } return false; };
const ver = async () => (await q('select agent_version v from devices where id=$1', [dev.id])).v;
try {
  ok(await until(async () => (await ver()) === '1.7.0'), 'starts from the package and reports 1.7.0');
  say('off', 'typed while it was off'); ok(await until(async () => (await q(`select 1 n from prompts where id='off'`))), 'prompt times arrive while text is off'); await admin.rpc('admin_set_setting', { p_key: 'prompt_text', p_value: true });
  ok(await until(() => { const s = JSON.parse(fs.readFileSync(path.join(ud, 'agent/agent-state.json'))); return s.policy && s.policy.prompt_text; }), 'the laptop learns that text is on'); say('new', 'Fix the cart, api_key=sk_live_1234567890abcdefghij please');
  ok(await until(async () => (await q(`select body from prompts where id='new'`)).body), 'prompt text arrives'); const b = (await q(`select body from prompts where id='new'`)).body;
  ok(/Fix the cart/.test(b) && !/sk_live/.test(b), 'with the key blanked: ' + b); ok((await q(`select body from prompts where id='old'`)).body === null, 'a prompt from before has no text'); ok((await q(`select body from prompts where id='off'`)).body === null, 'nor one typed while it was off');
  const c = await q('select session_id s, org_uuid o, extract(epoch from to_ts-from_ts) n, account_uuid a from cloud_activity'); ok(c.s === 'session_01E2Eabcdefghijk' && Number(c.n) === 18 * 60 && c.o.startsWith('1111') && c.a === 'acc-e2e', 'cloud session: 18 minutes on the right account'); ok((await q(`select cache_write_5m c from usage_events where id='msgnew'`)).c == 800, '5-minute cache writes are told apart');
  // forged, then real update (with a waiting time, then sent to everyone)
  await admin.rpc('admin_set_setting', { p_key: 'update_policy', p_value: { hold_hours: 24, hold_set: true } });
  sign(B, upd); const good = fs.readFileSync(path.join(upd, 'latest.json')); const j = JSON.parse(good); j.p = Buffer.from(Buffer.from(j.p, 'base64').toString().replace('"min_shell":"1.7.0"', '"min_shell":"1.0.0"')).toString('base64'); fs.writeFileSync(path.join(upd, 'latest.json'), JSON.stringify(j)); await sleep(12e3); ok((await ver()) === '1.7.0' && !fs.existsSync(path.join(ud, 'updates/active.json')), 'a changed manifest is ignored');
  fs.writeFileSync(path.join(upd, 'latest.json'), good); await sleep(9e3); ok((await ver()) === '1.7.0', 'a fresh version waits (24 h) on employee laptops'); await admin.rpc('admin_set_setting', { p_key: 'update_policy', p_value: { hold_hours: 24, approved: '9.0.1' } });
  ok(await until(async () => (await ver()) === '9.0.1', 40), '"send to everyone" installs it without admin rights'); const boot = () => JSON.parse(fs.readFileSync(path.join(ud, 'updates/boot.json'))); ok(await until(() => boot().tries === 0, 30), 'and it is marked good');
  fs.unlinkSync(path.join(upd, 'latest.json')); sign(C, upd, { published_at: '2020-01-01T00:00:00Z' }); ok(await until(() => boot().bad.includes('9.0.2'), 35), 'a broken version is given up'); await db.query(`update devices set agent_version='?' where id=$1`, [dev.id]); ok(await until(async () => (await ver()) === '9.0.1', 30), 'and the laptop is back on 9.0.1, still tracking');
} finally {
  if (failed) console.log(out.slice(-1500)); const { execFileSync } = await import('node:child_process');
  if (process.platform === 'win32') try { execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(T)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`]); } catch { /* gone */ } else p.kill('SIGKILL');
  await sleep(800); us.close(); server.close(); try { fs.rmSync(T, { recursive: true, force: true }); } catch { /* windows still holds a file */ }
}
console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED'); process.exit(failed ? 1 : 0);
