// Fast check of the weekly split: simulates two Claude accounts with known true usage
// (local, cloud, hidden) and compares what the database works out with the truth.
//   node scripts/test-cloud.mjs
import { startMock, KEY } from './mock-supabase.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { AdminClient } = require(path.join(ROOT, 'src/main/api.js'));
let failures = 0;
const ok = (c, m) => { console.log((c ? '  PASS ' : '  FAIL ') + m); if (!c) failures++; };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m}: ${Number(a).toFixed(1)} (true ${b.toFixed(1)})`);

const { db, server, url } = await startMock();
const admin = new AdminClient({ serverUrl: url, publicKey: KEY });
await admin.signIn('owner@test.local', 'pw');
const dev = {};
for (const n of ['A', 'B', 'Cloud', 'Dora']) dev[n] = await admin.rpc('admin_create_device', { p_name: n });
const ingest = (d, p) => db.query('select public.ingest($1, $2::jsonb) r', [dev[d].token, JSON.stringify(p)]).then((r) => r.rows[0].r);

const H = 3600e3, NOW = Date.now(), RATE = 0.05;          // 1 weighted unit costs 0.05% of a week
const acct = (n) => ({ uuid: 'acc-' + n, org: 'org-' + n, email: n + '@x.test', tier: 'default_claude_max_20x' });
for (const [d, a] of [['A', 1], ['B', 1], ['Cloud', 1], ['Dora', 2]]) await ingest(d, { account: acct(a) });

let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// org 1: weekly reset 3 days ago, + a FREE reset 1 day ago. org 2: weekly reset 20 h ago.
const weekStart = { 1: NOW - 72 * H, 2: NOW - 20 * H }, free1 = NOW - 26 * H;
const truth = {}, events = { A: [], B: [], Dora: [] }, cloud = [], hist = [];
const cum = { 1: 0, 2: 0 }, last = { 1: -1, 2: -1 };
const add = (k, v) => (truth[k] = (truth[k] || 0) + v);
let n = 0;
for (let t = NOW - 12 * 24 * H; t < NOW - 60e3; t += 10 * 60e3) {
  const vh = (t - NOW) / H + 24 * 1000 + 13, hour = Math.floor(vh) % 24, work = hour >= 4 && hour < 14, day = Math.floor(vh / 24);   // it is always 13:00 "now"

  for (const o of [1, 2]) {
    const prevWs = weekStart[o] - 7 * 24 * H;
    for (const r of [prevWs, weekStart[o], ...(o === 1 ? [free1] : [])]) if (t - 10 * 60e3 < r && t >= r) { cum[o] = 0; if (o === 1) { for (const k of ['A', 'B', 'Cloud', 'hidden']) truth[k] = 0; } else truth.Dora = 0; }
  }
  const ev = (who, units, org) => { events[who].push({ id: 'm' + n++, a: 'acc-' + org, s: 'ses-' + who + day, m: 'claude-opus-5-6', t: new Date(t).toISOString(), i: 0, o: Math.round(units * 5e4), cw: 0, cr: 0, src: 'desktop' }); cum[org] += units * RATE; add(who, units * RATE); };
  if (work) {
    ev('A', 2 + 3 * rnd(), 1); if (hour % 2) ev('B', 1 + 2 * rnd(), 1);
    ev('Dora', 3 + 4 * rnd(), 2);
    if (hour >= 9 && hour < 12 && day % 2 === 0) { const u = 6 + 5 * rnd(); cum[1] += u * RATE; add('Cloud', u * RATE); if (!cloud.some((c) => c.id === 'c' + day)) cloud.push({ id: 'c' + day, a: 'acc-1', org: 'org-1', s: 'session_' + day, k: 'cloud', f: new Date(t).toISOString(), t: new Date(t + 3 * H).toISOString() }); }
  }
  for (const o of [1, 2]) { const p = Math.floor(cum[o]); if (p !== last[o]) { last[o] = p; hist.push([o, p, t + 5 * 60e3]); } }
}
for (const w of ['A', 'B', 'Dora']) for (let i = 0; i < events[w].length; i += 400) await ingest(w, { events: events[w].slice(i, i + 400) });
await ingest('Cloud', { cloud });
const resetsAt = (o, t) => new Date(weekStart[o] + (t >= weekStart[o] ? 7 : 0) * 24 * H).toISOString();
for (const [o, p, t] of hist) await db.query(`insert into plan_limit_history (org_uuid, source, buckets, captured_at) values ($1,'oauth',$2,$3)`, ['org-' + o, JSON.stringify({ seven_day: { pct: p, resets_at: resetsAt(o, t) } }), new Date(t).toISOString()]);
for (const o of [1, 2]) await ingest(o === 1 ? 'A' : 'Dora', { limits: [{ org: 'org-' + o, source: 'oauth', account: 'acc-' + o, t: new Date(NOW).toISOString(), buckets: { seven_day: { pct: last[o], resets_at: resetsAt(o, NOW) } } }] });
// an account nobody knows, last seen 38 days ago
await db.query(`insert into plan_limits (org_uuid, source, buckets, captured_at) values ('org-old','desktop','{"seven_day":{"pct":14}}', now() - interval '38 days')`);

const plan = async () => { await db.query('delete from plan_cache'); await db.query('select public._refresh_segments(100000)'); return admin.rpc('admin_overview', { p_from: new Date(NOW - 7 * 24 * H).toISOString(), p_to: new Date(NOW + H).toISOString(), p_plan_week: true, p_tz: 'UTC' }); };
let o = await plan();
const id = Object.fromEntries(Object.entries(dev).map(([k, v]) => [k, v.id]));
const org = (x, k) => x.plan.find((p) => p.org_uuid === k);
const of = (p, d) => Number((p.by_device.find((x) => x.device_id === id[d]) || {}).of_limit || 0);
const cl = (p, d) => p.cloud.filter((c) => c.device_id === id[d]).reduce((a, c) => a + Number(c.pct), 0);
console.log('\n[weekly split]');
let p1 = org(o, 'org-1'), p2 = org(o, 'org-2');
near(Number(p1.rate) * 1000, RATE * 1000, RATE * 1000 * 0.12, 'price of 1% learned (x1000)');
near(of(p1, 'A'), truth.A, 1.5, 'A, local work'); near(of(p1, 'B'), truth.B, 1.2, 'B, local work');
near(cl(p1, 'Cloud'), truth.Cloud, 2, 'cloud user is named with the right share');
near(Number(p1.untracked), 0, 1.2, 'nothing is left over'); near(of(p2, 'Dora'), truth.Dora, 1.2, 'other account, fully tracked'); ok(Number(p2.untracked) === 0, 'no false "not tracked" on it');
ok(Math.abs(Date.parse(p1.week_start) - free1) < 8 * H, 'free reset restarts the week');
ok(!o.plan.some((p) => p.org_uuid === 'org-old') && !o.limits.some((l) => l.org_uuid === 'org-old'), 'unknown old account has no card');

console.log('\n[plan week per account]');
const sum = (d) => Number((o.by_device.find((x) => x.device_id === id[d]) || {}).cost || 0);
const want = (d, from) => events[d].filter((e) => Date.parse(e.t) >= from).reduce((a, e) => a + e.o * 20 / 1e6, 0);
near(sum('Dora'), want('Dora', Date.parse(p2.week_start)), 0.5, 'Dora counts from her account\'s own reset');
near(sum('A'), want('A', Date.parse(p1.week_start)), 0.5, 'A counts from the other account\'s reset');

const du = (await db.query('select public.device_usage($1) r', [dev.Cloud.token])).rows[0].r;
console.log('\n[hidden use nobody admits to]');
{ // 6 more % within the last 2 hours, no laptop had a cloud session open
  const before = { A: of(p1, 'A'), C: cl(p1, 'Cloud') };
  await db.query('delete from cloud_activity where to_ts > $1', [new Date(NOW - 3 * H).toISOString()]);
  for (let k = 1; k <= 6; k++) await db.query(`insert into plan_limit_history (org_uuid, source, buckets, captured_at) values ('org-1','oauth',$1,$2)`, [JSON.stringify({ seven_day: { pct: last[1] + k, resets_at: resetsAt(1, NOW) } }), new Date(NOW + k * 1000).toISOString()]);
  await ingest('A', { limits: [{ org: 'org-1', source: 'oauth', account: 'acc-1', t: new Date(NOW + 8000).toISOString(), buckets: { seven_day: { pct: last[1] + 6, resets_at: resetsAt(1, NOW) } } }] });
  o = await plan(); p1 = org(o, 'org-1');
  near(of(p1, 'A'), before.A, 0.3, 'tracked people do not get the blame');
  near(Number(p1.untracked) + cl(p1, 'Cloud'), before.C + 6, 1.5, 'it shows as hidden use');
}

console.log('\n[laptop side]');
ok(du.accounts.length === 1 && Number(du.accounts[0].cloud) > 0 && Number(du.accounts[0].now) === last[1] && !JSON.stringify(du).includes('"A"'), 'an employee sees only their own % and the account total');
await db.query('select public.device_usage($1)', ['nope']).then(() => ok(false, 'bad token'), () => ok(true, 'wrong token is refused'));

console.log('\n[prompt text]');
const t = new Date(NOW - 5 * 60e3).toISOString();
ok((await ingest('A', { prompts: [{ id: 'p0', a: 'acc-1', s: 'ses-x', t, x: 'early' }] })).prompt_text === false && !(await db.query(`select body from prompts where id='p0'`)).rows[0].body, 'off until the owner turns it on');
await admin.rpc('admin_set_setting', { p_key: 'prompt_text', p_value: true });
await ingest('A', { prompts: [{ id: 'p1', a: 'acc-1', s: 'ses-x', t, src: 'cli', x: 'Fix the 100% broken_checkout' }], events: [{ id: 'mx', a: 'acc-1', s: 'ses-x', m: 'claude-opus-5-6', t: new Date(NOW - 4 * 60e3).toISOString(), o: 1000 }] });
const pr = (q) => admin.rpc('admin_prompts', { p_from: new Date(NOW - H).toISOString(), p_to: new Date(NOW + H).toISOString(), p_q: q });
let r = await pr('100%'); ok(r.prompts.length === 1 && r.prompts[0].x.includes('checkout') && Number(r.prompts[0].n) === 1, 'admin sees the text with its responses'); ok((await pr('1000%')).prompts.length === 0, 'search treats % literally');
await admin.rpc('admin_set_setting', { p_key: 'prompt_text', p_value: false });
const res = await ingest('A', { prompts: [{ id: 'p2', a: 'acc-1', s: 'ses-x', t, x: 'secret plan' }] });
ok(res.prompt_text === false && !(await pr('')).prompts.find((x) => x.id === 'p2').x, 'text is not stored when switched off');
const staff = new AdminClient({ serverUrl: url, publicKey: KEY }); await staff.signIn('staff@test.local', 'pw');
await staff.rpc('admin_prompts', { p_from: t, p_to: t }).then(() => ok(false, 'staff read prompts'), () => ok(true, 'nobody but the admin can read prompts'));

console.log('\n[desktop knows the account]');
await ingest('B', { events: [{ id: 'mz', a: 'acc-1', s: 'ses-z', m: 'claude-opus-5-6', t, o: 10 }] });
await ingest('B', { sessions: [{ id: 'ses-z', a: 'acc-2', dsid: 'local_z', c: t, l: t }] });
ok((await db.query(`select account_uuid a from usage_events where id='mz'`)).rows[0].a === 'acc-2', 'usage moves to the account the desktop session belongs to');
ok((await admin.rpc('admin_overview', { p_from: t, p_to: new Date(NOW + H).toISOString() })).plan.length === 2, 'the old 1.6 call still works');
server.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED'); process.exit(failures ? 1 : 0);
