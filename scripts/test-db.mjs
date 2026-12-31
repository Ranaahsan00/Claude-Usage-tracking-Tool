// End-to-end test without a Supabase account:
//   PGlite (real Postgres in WASM) + a tiny PostgREST/Auth imitation +
//   the real agent worker reading THIS computer's Claude data.
// Usage: node scripts/test-db.mjs
import { startMock, ADMIN, NOBODY, KEY } from './mock-supabase.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { AdminClient, testDevice } = require(path.join(ROOT, 'src/main/api.js'));

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  PASS ' : '  FAIL ') + msg); if (!cond) failures++; };

const { db, server, url: URL_ } = await startMock();

// ---- admin flow -------------------------------------------------------------
console.log('\n[security]');
const staff = new AdminClient({ serverUrl: URL_, publicKey: KEY });
await staff.signIn('staff@test.local', 'pw');
await staff.rpc('admin_overview', { p_from: '2020-01-01', p_to: '2030-01-01' }).then(
  () => ok(false, 'non-admin user can read overview'), (e) => ok(/not authorized/.test(e.message), 'non-admin user is rejected: ' + e.message));
const anonCall = await fetch(URL_ + '/rest/v1/rpc/admin_overview', { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_from: '2020-01-01', p_to: '2030-01-01' }) });
ok(anonCall.status === 403, 'anonymous caller cannot call admin_overview (HTTP ' + anonCall.status + ')');
const priv = await db.query(`select has_table_privilege('anon','public.usage_events','select') a, has_table_privilege('authenticated','public.devices','select') b, has_function_privilege('anon','public.admin_create_device(text)','execute') c`);
ok(!priv.rows[0].a && !priv.rows[0].b && !priv.rows[0].c, 'anon/authenticated have no direct table access or admin functions');
await testDevice(URL_, KEY, 'wrong-token').then(() => ok(false, 'bad device token accepted'), (e) => ok(/invalid or revoked/.test(e.message), 'bad device token rejected'));

const admin = new AdminClient({ serverUrl: URL_, publicKey: KEY });
await admin.signIn('owner@test.local', 'pw');
ok((await admin.rpc('admin_whoami')).ok, 'admin can sign in');
const dev = await admin.rpc('admin_create_device', { p_name: 'Test laptop' });
ok(dev.token && dev.token.length === 64, 'device created with 256-bit token');
const stored = await db.query(`select token_hash from public.devices where id = $1`, [dev.id]);
ok(stored.rows[0].token_hash !== dev.token, 'only the token hash is stored');

// ---- real worker on this computer's data ------------------------------------
console.log('\n[agent upload of this computer\'s real Claude data]');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-test-'));
const worker = require(path.join(ROOT, 'src/agent/worker.js'));
const t0 = Date.now();
worker.start({ serverUrl: URL_, publicKey: KEY, token: dev.token, dataDir, oauthLimits: false });
let st;
for (let i = 0; i < 600; i++) {
  await new Promise((r) => setTimeout(r, 500));
  st = worker._status();
  if (st.last_sync_at && st.pending === 0) break;
  if (st.last_error && i % 10 === 0) console.log('  worker error:', st.last_error);
  if (st.last_error && i > 60) break;
}
ok(st.last_sync_at && st.pending === 0, `worker uploaded everything (${st.uploaded_events} events in ${Date.now() - t0} ms)`);

const counts = (await db.query(`select (select count(*) from usage_events) ev, (select count(*) from sessions) ses,
  (select count(*) from limit_hits) hits, (select count(*) from plan_limits) lim, (select count(*) from accounts) acc`)).rows[0];
console.log('  rows:', counts);
const uniq = (await db.query('select count(distinct id) n from usage_events')).rows[0].n;
ok(Number(counts.ev) === Number(uniq) && Number(counts.ev) <= st.uploaded_events && Number(counts.ev) > 0,
  `each API response stored once (${counts.ev} unique of ${st.uploaded_events} sent incl. partial+final copies)`);
ok(Number(counts.ses) > 0 && Number(counts.acc) === 1, 'sessions and account stored');

// replay the same events: must not duplicate
const sample = (await db.query(`select id, session_id s, model m, ts, input_tokens i, output_tokens o, cache_write cw, cache_read cr from usage_events limit 50`)).rows;
await fetch(URL_ + '/rest/v1/rpc/ingest', { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_token: dev.token, p_payload: { events: sample.map((e) => ({ ...e, t: new Date(e.ts).toISOString() })) } }) });
const after = (await db.query(`select count(*) n from usage_events`)).rows[0].n;
ok(Number(after) === Number(counts.ev), 're-sent events are deduplicated');

// ---- dashboard query ----------------------------------------------------------
console.log('\n[dashboard]');
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const t1 = Date.now();
const ov = await admin.rpc('admin_overview', { p_from: '2020-01-01T00:00:00Z', p_to: '2030-01-01T00:00:00Z', p_account: null, p_tz: tz });
console.log(`  overview in ${Date.now() - t1} ms, ${(JSON.stringify(ov).length / 1024).toFixed(0)} KB`);
console.log('  totals:', ov.totals);
console.table(ov.by_model.map((m) => ({ model: m.model, label: m.label, requests: m.requests, tokens: m.tokens, cost: m.cost })));
ok(ov.by_device.length === 1 && ov.by_device[0].device_id === dev.id, 'usage attributed to the right device');
ok(Number(ov.totals.requests) === Number(counts.ev), 'totals match stored events');
ok(ov.sessions.length > 0 && ov.sessions.every((s) => !s.title), 'sessions are listed without chat titles');
ok((await db.query('select count(*) n from sessions where title is not null')).rows[0].n == 0, 'no chat titles stored');
console.log('  sample sessions:', ov.sessions.slice(0, 3).map((s) => `${s.project} | ${s.source}/${s.kind} | ${Object.keys(s.models || {}).join(',')} | $${Number(s.cost).toFixed(2)}`));
ok(ov.daily.length > 0 && ov.devices[0].online === true, 'daily series present and device online');
console.log('  limits:', JSON.stringify(ov.limits.map((l) => ({ source: l.source, buckets: l.buckets }))));
console.log('  limit hits:', ov.limit_hits.map((h) => `${h.ts} ${h.limit_type} resets ${h.resets_at}`));

// prompt times, per-account split, hourly activity, weekly breakdown, session timeline
const nPrompts = Number((await db.query('select count(*) n from prompts')).rows[0].n);
ok(nPrompts > 0, `prompt times stored (${nPrompts}), no prompt text column exists`);
const cols = (await db.query(`select column_name from information_schema.columns where table_name = 'prompts'`)).rows.map((r) => r.column_name);
ok(!cols.some((c) => /text|content|message/.test(c)), 'prompts table has no content column: ' + cols.join(','));
ok(ov.by_device_account.length >= 1 && ov.by_hour.length > 0 && ov.sessions.some((s) => s.prompts > 0 && Array.isArray(s.hours)), 'by_device_account, by_hour and session hours/prompts present');
console.log('  plan:', JSON.stringify(ov.plan.map((p) => ({ pct: p.pct, src: p.source, week_start: p.week_start, resets: p.resets_at, known: p.reset_known, w: p.weight_total, before: p.weight_before_reading, devs: p.by_device.length }))));
ok(Array.isArray(ov.plan) && ov.plan.length >= 1 && ov.plan[0].by_device.length === 1, 'weekly breakdown per account present');
const busy = ov.sessions.filter((s) => s.prompts > 0).sort((a, b) => b.n - a.n)[0];
const det = await admin.rpc('admin_session_detail', { p_session_id: busy.session_id, p_tz: tz });
ok(det.calls.length === Number(busy.n) && det.prompts.length >= Number(busy.prompts) && det.session, `session timeline: ${det.calls.length} calls, ${det.prompts.length} prompts`);
await staff.rpc('admin_session_detail', { p_session_id: busy.session_id }).then(() => ok(false, 'non-admin can read a timeline'), () => ok(true, 'non-admin cannot read a timeline'));

// upgrade from a v1 agent state: history is re-read only for prompt times
{
  const { Collector } = require(path.join(ROOT, 'src/agent/collector.js'));
  const v2 = JSON.parse(fs.readFileSync(path.join(dataDir, 'agent-state.json'), 'utf8'));
  ok(v2.v === 2, 'agent state is v2');
  const v1 = JSON.parse(JSON.stringify(v2)); v1.v = 1; delete v1.acctOrg;
  for (const r of Object.values(v1.files)) delete r.replay;
  const c = new Collector(v1, { oauthLimits: false });
  const out = await c.tick();
  ok(out.prompts.length >= nPrompts - 5 && out.events.length < 50, `v1 → v2 upgrade backfills ${out.prompts.length} prompt times and re-sends only ${out.events.length} events`);
  const out2 = await c.tick();
  ok(out2.prompts.length === 0, 'second pass after upgrade sends nothing again');
}

const acctFiltered = await admin.rpc('admin_overview', { p_from: '2020-01-01', p_to: '2030-01-01', p_account: 'not-an-account', p_tz: tz });
ok(Number(acctFiltered.totals.requests) === 0, 'account filter isolates usage of a different Claude account');

// removing a Claude account wipes its usage and its limit readings
{
  const acc = (await db.query('select account_uuid from accounts limit 1')).rows[0].account_uuid;
  await staff.rpc('admin_delete_account', { p_account: acc }).then(() => ok(false, 'non-admin removed an account'), () => ok(true, 'non-admin cannot remove an account'));
  const r = await admin.rpc('admin_delete_account', { p_account: acc });
  const left = (await db.query(`select (select count(*) from accounts) a, (select count(*) from usage_events where account_uuid = $1) e, (select count(*) from plan_limits) l`, [acc])).rows[0];
  ok(Number(left.a) === 0 && Number(left.e) === 0 && Number(left.l) === 0, `account removed with its usage (${r.events_deleted} events) and limit readings`);
}

// a hidden organisation's limit readings are deleted and never accepted again
{
  const ORG = 'org-old-desktop-reading';
  const send = () => db.query(`select public.ingest($1, $2::jsonb)`, [dev.token, JSON.stringify({ limits: [{ org: ORG, source: 'desktop', t: new Date().toISOString(), buckets: { seven_day: { pct: 14 }, five_hour: { pct: 100 } } }] })]);
  await send();
  ok(Number((await db.query('select count(*) n from plan_limits where org_uuid = $1', [ORG])).rows[0].n) === 1, 'stale desktop reading of an unknown account arrives');
  await staff.rpc('admin_hide_org', { p_org: ORG }).then(() => ok(false, 'non-admin hid an account'), () => ok(true, 'non-admin cannot hide an account'));
  await admin.rpc('admin_hide_org', { p_org: ORG });
  await send();
  const n = (await db.query(`select (select count(*) from plan_limits where org_uuid = $1) l, (select count(*) from plan_limit_history where org_uuid = $1) h`, [ORG])).rows[0];
  ok(Number(n.l) === 0 && Number(n.h) === 0, 'hidden account stays gone even when a laptop uploads it again');
  await admin.rpc('admin_unhide_org', { p_org: ORG });
  await send();
  ok(Number((await db.query('select count(*) n from plan_limits where org_uuid = $1', [ORG])).rows[0].n) === 1, 'unhidden account is accepted again');
  await db.query('delete from plan_limits where org_uuid = $1', [ORG]);
  await db.query('delete from plan_limit_history where org_uuid = $1', [ORG]);
}

// a free reset in the middle of the week (the % drops, the reset time stays): the week restarts there
{
  const ORG = 'org-free-reset';
  const H = 3600e3, now = Date.now(), reset = new Date(now + 26 * H);
  const send = (agoH, pct, ms = 0) => db.query(`select public.ingest($1, $2::jsonb)`, [dev.token, JSON.stringify({ limits: [{
    org: ORG, source: 'oauth', t: new Date(now - agoH * H).toISOString(),
    buckets: { seven_day: { pct, resets_at: new Date(reset.getTime() + ms).toISOString() } } }] })]);
  const histN = async () => Number((await db.query('select count(*) n from plan_limit_history where org_uuid = $1', [ORG])).rows[0].n);
  const weekStart = async () => {
    const plan = (await db.query('select public._plan_breakdown() p')).rows[0].p;
    return Date.parse(plan.find((p) => p.org_uuid === ORG).week_start);
  };
  await db.query(`insert into accounts (account_uuid, email, org_uuid) values ('acc-free-reset', 'free@reset.test', $1)`, [ORG]);
  await send(100, 40);
  const normal = await weekStart();
  ok(Math.abs(normal - (reset.getTime() - 7 * 24 * H)) < 60e3, 'normal week starts 7 days before the reset time');
  await send(30, 100); await send(29.5, 100, 137); await send(29, 100, 912);
  ok(await histN() === 2, 'same reading with different milliseconds in resets_at is stored once in history');
  await send(28, 2);
  const ws = await weekStart();
  ok(Math.abs(ws - (now - 29 * H)) < 5 * 60e3, `after a free reset (100% → 2%) the week restarts at the drop (${new Date(ws).toISOString()})`);
  await send(1, 11);
  ok(Math.abs((await weekStart()) - ws) < 60e3, 'normal use after the reset does not move the week start');
  await db.query('delete from plan_limits where org_uuid = $1', [ORG]);
  await db.query('delete from plan_limit_history where org_uuid = $1', [ORG]);
}

// self-join: employee asks with a secret, admin approves, the secret becomes the device token
{
  const { anonRpc } = require(path.join(ROOT, 'src/main/api.js'));
  const secret = 'ab'.repeat(32);
  const r1 = await anonRpc(URL_, KEY, 'device_request', { p_secret: secret, p_name: 'New Person', p_info: { hostname: 'PC-9', os_user: 'np', platform: 'win32' } });
  ok(r1.status === 'pending', 'join request is pending');
  await testDevice(URL_, KEY, secret).then(() => ok(false, 'pending request can upload'), () => ok(true, 'pending request cannot upload yet'));
  const list = await admin.rpc('admin_requests');
  const req = list.requests.find((x) => x.name === 'New Person');
  ok(req && !('secret_hash' in req), 'admin sees the request (without its secret hash)');
  await staff.rpc('admin_decide_request', { p_id: req.id, p_approve: true }).then(() => ok(false, 'non-admin approved'), () => ok(true, 'non-admin cannot approve'));
  await admin.rpc('admin_decide_request', { p_id: req.id, p_approve: true, p_name: 'New Person (laptop)' });
  const st2 = await anonRpc(URL_, KEY, 'device_request_status', { p_secret: secret });
  ok(st2.status === 'approved' && st2.name === 'New Person (laptop)', 'laptop sees approval with the admin-chosen name');
  await testDevice(URL_, KEY, secret).then(() => ok(true, 'approved laptop uploads with its own secret'), (e) => ok(false, 'approved laptop: ' + e.message));
  const s2 = 'cd'.repeat(32);
  await anonRpc(URL_, KEY, 'device_request', { p_secret: s2, p_name: 'Someone', p_info: { hostname: 'PC-10' } });
  const rq2 = (await admin.rpc('admin_requests')).requests.find((x) => x.name === 'Someone');
  await admin.rpc('admin_decide_request', { p_id: rq2.id, p_approve: false });
  ok((await anonRpc(URL_, KEY, 'device_request_status', { p_secret: s2 })).status === 'rejected', 'rejected request is reported as rejected');
  await admin.rpc('admin_set_join_open', { p_open: false });
  await anonRpc(URL_, KEY, 'device_request', { p_secret: 'ef'.repeat(32), p_name: 'Late' }).then(() => ok(false, 'closed join accepted'), (e) => ok(/closed/.test(e.message), 'join requests can be closed by the admin'));
  await admin.rpc('admin_set_join_open', { p_open: true });
}

// revoke → laptop is locked out
await admin.rpc('admin_update_device', { p_id: dev.id, p_revoked: true });
await testDevice(URL_, KEY, dev.token).then(() => ok(false, 'revoked device accepted'), () => ok(true, 'revoked device is locked out'));
// rotate → new code works again
const rot = await admin.rpc('admin_rotate_device', { p_id: dev.id });
await testDevice(URL_, KEY, rot.token).then(() => ok(true, 'rotated code works'), (e) => ok(false, 'rotated code: ' + e.message));
await testDevice(URL_, KEY, dev.token).then(() => ok(false, 'old code still works after rotate'), () => ok(true, 'old code dead after rotate'));
// pruning
const pr = await db.query(`select public.prune_old_data(100000) r`);
ok(pr.rows[0].r.events_deleted === 0, 'prune keeps recent data');

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
fs.rmSync(dataDir, { recursive: true, force: true });
server.close();
process.exit(failures ? 1 : 0);
