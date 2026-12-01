'use strict';
// Background agent. Runs in an Electron utilityProcess (or plain node for
// testing). Every 10 s: collect new usage → durable outbox → upload.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Collector } = require('./collector');

const TICK_MS = 10 * 1000;
const BATCH_EVENTS = 500;
const BATCH_SESSIONS = 300;
const BATCH_PROMPTS = 1000;
const PROMPTS_MAX = 60000;  // kept while the server is too old to accept them
const MAX_BATCHES_PER_TICK = 12;
const VERSION = require('../../package.json').version;

let cfg = null;
let collector = null;
let statePath, outboxPath;
let outbox = { events: [], sessions: {}, hits: [], limits: {}, prompts: [] };
let serverTakesPrompts = true;
let running = false;
let batchSize = BATCH_EVENTS;   // shrinks if the server rejects a batch, so one bad record can't block the queue
let badStreak = 0;
let timer = null;
const status = {
  started_at: Date.now(), last_scan_at: null, last_sync_at: null, last_error: null,
  uploaded_events: 0, revoked: false, scan_ms: null, dropped: 0,
};

function send(msg) {
  if (process.parentPort) process.parentPort.postMessage(msg);
  else if (process.send) process.send(msg);
  else if (msg.type === 'status' && process.env.AGENT_DEBUG) console.log(JSON.stringify(msg.status));
}

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

function writeJsonAtomic(p, obj) {
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, p);
}

function pendingCount() {
  return outbox.events.length + Object.keys(outbox.sessions).length + outbox.hits.length + Object.keys(outbox.limits).length +
    (serverTakesPrompts ? outbox.prompts.length : 0);
}

function headers() {
  const h = { 'Content-Type': 'application/json', apikey: cfg.publicKey };
  // legacy anon keys are JWTs and also go in Authorization; new sb_publishable_ keys must not
  if (/^eyJ/.test(cfg.publicKey)) h.Authorization = 'Bearer ' + cfg.publicKey;
  return h;
}

async function rpc(fn, body) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(cfg.serverUrl.replace(/\/+$/, '') + '/rest/v1/rpc/' + fn, {
      method: 'POST', headers: headers(), body: JSON.stringify(body), signal: ctl.signal,
    });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch { /* not json */ }
    if (!r.ok) {
      const msg = (j && (j.message || j.error || j.hint)) || text.slice(0, 200) || 'HTTP ' + r.status;
      const err = new Error(msg);
      err.status = r.status;
      throw err;
    }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Server did not answer in time — will retry');
    if (!e.status) throw new Error('Cannot reach the server (no internet?) — will retry');
    throw e;
  } finally { clearTimeout(t); }
}

function devicePayload() {
  let user = '';
  try { user = os.userInfo().username; } catch { /* ignore */ }
  return { hostname: os.hostname(), os_user: user, platform: process.platform + ' ' + os.release(), version: VERSION };
}

function summaryStatus() {
  const s = collector ? collector.summary() : {};
  return {
    ...status,
    pending: pendingCount(),
    account: s.account || null,
    roots: s.roots || [],
    files: s.files || 0,
    sessions: s.sessions || 0,
    today: s.today || {},
    stats: s.stats || {},
    oauth_error: s.oauthError || null,
    oauth: s.oauthState || null,
  };
}

async function upload() {
  if (!cfg || !cfg.serverUrl || !cfg.token || status.revoked) return;
  let batches = 0;
  do {
    const ev = outbox.events.slice(0, batchSize);
    const sesKeys = Object.keys(outbox.sessions).slice(0, BATCH_SESSIONS);
    const hits = outbox.hits.slice(0, 200);
    const limKeys = Object.keys(outbox.limits);
    const prompts = outbox.prompts.slice(0, BATCH_PROMPTS);
    const s = collector.summary();
    const payload = {
      device: devicePayload(),
      account: s.account || null,
      status: { pending: pendingCount(), files: s.files, roots: (s.roots || []).length, oauth: s.oauthState || null, oauth_error: s.oauthError || null, version: VERSION, guard: cfg.guard || null },
      events: ev,
      sessions: sesKeys.map((k) => outbox.sessions[k]),
      limit_hits: hits,
      limits: limKeys.map((k) => outbox.limits[k]),
      prompts,
    };
    let res;
    try {
      res = await rpc('ingest', { p_token: cfg.token, p_payload: payload });
    } catch (e) {
      // 400-type rejection of the data itself (not auth / network / server down)
      if (e.status === 400 && !/token/i.test(e.message)) {
        if (batchSize > 1) batchSize = Math.max(1, Math.floor(batchSize / 2));
        else if (++badStreak >= 3) { outbox.events.splice(0, 1); status.dropped++; badStreak = 0; }
      }
      throw e;
    }
    badStreak = 0;
    batchSize = Math.min(BATCH_EVENTS, batchSize * 2);
    // success: drop what was sent (new items may have been appended meanwhile — keep those)
    outbox.events.splice(0, ev.length);
    for (const k of sesKeys) if (outbox.sessions[k] === payload.sessions[sesKeys.indexOf(k)]) delete outbox.sessions[k];
    outbox.hits.splice(0, hits.length);
    for (const k of limKeys) delete outbox.limits[k];
    // an older server ignores prompts: keep them until the database is updated
    serverTakesPrompts = !!(res && Object.prototype.hasOwnProperty.call(res, 'prompts'));
    if (serverTakesPrompts) outbox.prompts.splice(0, prompts.length);
    else if (outbox.prompts.length > PROMPTS_MAX) outbox.prompts.splice(0, outbox.prompts.length - PROMPTS_MAX);
    status.uploaded_events += ev.length;
    batches++;
  } while (pendingCount() > 0 && batches < MAX_BATCHES_PER_TICK);
  writeJsonAtomic(outboxPath, outbox);
  status.last_sync_at = Date.now();
}

async function tick() {
  if (running) return;
  running = true;
  try {
    const t0 = Date.now();
    const out = await collector.tick();
    status.scan_ms = Date.now() - t0;
    status.last_scan_at = Date.now();
    outbox.events.push(...out.events);
    for (const s of out.sessions) outbox.sessions[s.id] = s;
    outbox.hits.push(...out.hits);
    for (const p of out.prompts) outbox.prompts.push(p);
    for (const l of out.limits) outbox.limits[l.org + '|' + l.source] = l;
    // outbox first, then offsets: nothing is lost if we crash in between
    writeJsonAtomic(outboxPath, outbox);
    writeJsonAtomic(statePath, collector.s);
    try {
      await upload();
      status.last_error = null;
    } catch (e) {
      status.last_error = String(e.message || e).slice(0, 300);
      if (e.status && /invalid or revoked device token/i.test(status.last_error)) status.revoked = true;
    }
  } catch (e) {
    status.last_error = 'scan: ' + String(e.message || e).slice(0, 300);
  } finally {
    running = false;
    send({ type: 'status', status: summaryStatus() });
  }
}

function start(config) {
  cfg = config;
  status.revoked = false;
  const dir = cfg.dataDir;
  fs.mkdirSync(dir, { recursive: true });
  statePath = path.join(dir, 'agent-state.json');
  outboxPath = path.join(dir, 'outbox.json');
  if (!collector) {
    collector = new Collector(readJson(statePath, null), { oauthLimits: cfg.oauthLimits !== false });
    outbox = Object.assign({ events: [], sessions: {}, hits: [], limits: {}, prompts: [] }, readJson(outboxPath, {}));
    if (!Array.isArray(outbox.prompts)) outbox.prompts = [];
  }
  if (timer) clearInterval(timer);
  timer = setInterval(tick, TICK_MS);
  tick();
}

function onMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'config') start(msg.config);
  else if (msg.type === 'sync-now') tick();
  else if (msg.type === 'guard' && cfg) cfg.guard = msg.guard;
  else if (msg.type === 'status') send({ type: 'status', status: summaryStatus() });
}

if (process.parentPort) process.parentPort.on('message', (e) => onMessage(e.data));
else if (process.send) process.on('message', onMessage);

module.exports = { start, tick, onMessage, _status: () => summaryStatus() };
