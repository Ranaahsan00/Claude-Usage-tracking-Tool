// A test server with a made-up team, for trying the Android admin app in the emulator.
//   node scripts/serve-mobile-test.mjs      → http://10.0.2.2:54330 from the emulator
// Sign in with owner@test.local / pw, key eyJ-test-anon-key.
import { startMock, KEY } from './mock-supabase.mjs';
import { createRequire } from 'node:module'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url), ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { db, url } = await startMock(Number(process.env.PORT || 54330));
const { AdminClient } = require(path.join(ROOT, 'src/main/api.js'));
const admin = new AdminClient({ serverUrl: url, publicKey: KEY }); await admin.signIn('owner@test.local', 'pw');
const ingest = (token, p) => fetch(url + '/rest/v1/rpc/ingest', { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_token: token, p_payload: p }) }).then((r) => r.json());
await admin.rpc('admin_set_setting', { p_key: 'prompt_text', p_value: true });

const ORG_A = 'aaaaaaaa-0000-4000-8000-000000000001', ORG_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const ACC = { A: { uuid: 'acc-a', email: 'studio@example.com', name: 'Studio', org: ORG_A, tier: 'default_claude_max_20x' },
  B: { uuid: 'acc-b', email: 'design@example.com', name: 'Design', org: ORG_B, tier: 'default_claude_max_5x' } };
const people = [['Oliver Bennett', 'A', 9], ['Emily Clarke', 'A', 4], ['James Walker', 'A', 14], ['Sophie Hughes', 'B', 6], ['Harry Mitchell', 'B', 3], ['Charlotte Reed', 'B', 0]];
const models = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2', 'claude-haiku-5-5'];
const projects = ['checkout-service', 'mobile-app', 'marketing-site', 'data-pipeline', 'admin-portal'];
const asks = ['Fix the failing cart test and explain why it broke', 'Add pagination to the orders API', 'Why is the build slow on CI? Look at the webpack config',
  'Write unit tests for the invoice parser', 'Refactor the auth middleware so it is easier to read', 'The date picker shows the wrong month on Safari, please check'];
let n = 0; const now = Date.now(), H = 3600e3;
for (const [name, acc, load] of people) {
  const dev = await admin.rpc('admin_create_device', { p_name: name }), a = ACC[acc];
  const ev = [], ses = [], pr = [];
  for (let s = 0; s < load; s++) {
    const sid = `s-${name.split(' ')[0]}-${s}`, start = now - (s * 11 + (n % 5)) * H - 20 * 60e3, proj = projects[(s + n) % projects.length];
    const kind = s % 7 === 3 ? 'cloud' : 'local', src = s % 3 === 0 ? 'desktop' : 'cli';
    ses.push({ id: sid, a: a.uuid, project: proj, cwd: '/work/' + proj, src, kind, m: models[s % 3], c: new Date(start).toISOString(), l: new Date(start + 50 * 60e3).toISOString() });
    if (kind === 'cloud') continue;
    for (let p = 0; p < 3; p++) {
      const pt = start + p * 15 * 60e3; pr.push({ id: `${sid}-p${p}`, a: a.uuid, s: sid, t: new Date(pt).toISOString(), src, x: asks[(s + p + n) % asks.length] });
      for (let k = 0; k < 4 + (s % 3); k++) ev.push({ id: `${sid}-p${p}-e${k}`, a: a.uuid, s: sid, m: models[(s + k) % (k > 3 ? 4 : 3)], t: new Date(pt + (k + 1) * 40e3).toISOString(),
        i: 1200 + k * 300, o: 900 + s * 120, cw: 4000, cr: 60000 + k * 9000, sc: k === 5 });
    }
  }
  const lim = acc === 'A' ? { org: ORG_A, source: 'oauth', t: new Date(now - 4 * 60e3).toISOString(), buckets: { seven_day: { pct: 46, resets_at: new Date(now + 3 * 24 * H).toISOString() }, five_hour: { pct: 22, resets_at: new Date(now + 2 * H).toISOString() } } }
    : { org: ORG_B, source: 'desktop', t: new Date(now - 30 * 60e3).toISOString(), buckets: { seven_day: { pct: 31 }, five_hour: { pct: 64 } } };
  await ingest(dev.token, { device: { hostname: name.split(' ')[0].toUpperCase() + (n % 2 ? '-MBP' : '-PC'), os_user: name.split(' ')[0].toLowerCase(), version: '1.7.4' }, account: a, now: { uuid: a.uuid, org: a.org }, sessions: ses, events: ev, prompts: pr, limits: load ? [lim] : [],
    cloud: ses.filter((x) => x.kind === 'cloud').map((x) => ({ id: 'c-' + x.id, a: a.uuid, org: a.org, s: x.id, k: 'session', f: x.c, t: x.l })),
    limit_hits: name.startsWith('James') ? [{ id: 'hit-1', s: ses[0].id, t: new Date(now - 26 * H).toISOString(), k: 'five_hour', r: new Date(now - 22 * H).toISOString() }] : [],
    status: { agent: '1.7.4', pending: 0, guard: { checked_at: new Date().toISOString(), watchdog: n % 4 === 2 ? 'user' : 'machine', autostart: true }, oauth: n % 3 ? 'ok' : 'no-login' } });
  n++;
}
for (const [nm, host, pf] of [['Thomas Wright', 'THOMAS-LAPTOP', 'win32'], ['Lucy Parker', 'Lucys-MacBook-Pro', 'darwin']])
  await db.query(`insert into public.device_requests (secret_hash, name, hostname, os_user, platform, status) values (md5($1), $1, $2, $3, $4, 'pending')`, [nm, host, nm.split(' ')[0].toLowerCase(), pf]);
await db.query('delete from public.plan_cache');
console.log('ready at', url, '— emulator: http://10.0.2.2:' + new URL(url).port);
