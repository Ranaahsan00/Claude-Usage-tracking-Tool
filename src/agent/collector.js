'use strict';
// Reads Claude Code transcripts + Claude desktop metadata incrementally and
// turns them into small upload records. What the person typed is included (secrets
// blanked, see redact.js) from the moment the admin switched that on (the employee's panel says so); Claude's answers never.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const paths = require('./paths');
const { costOf } = require('../shared/pricing');
const { DesktopLog } = require('./desktoplog');
const { promptText } = require('./redact');

const CHUNK = 8 * 1024 * 1024;
const RECENT_MAX = 8000;
const STATS_DAYS = 35;
const OAUTH_EVERY_MS = 60 * 1000;

const STATE_V = 2;
function newState() {
  return { v: STATE_V, files: {}, tx: {}, dmeta: {}, dfiles: {}, sentSessions: {}, sentLimits: {}, recent: {}, stats: {}, hitsSeen: {}, acctOrg: {}, acctLog: [], dlog: {}, spans: {} };
}

// v1 → v2: prompt times were not collected before. Re-read every transcript once
// from the start, but only pick up prompts from the part that was already read.
function migrate(state) {
  if (!state || typeof state !== 'object') return newState();
  if (state.v === STATE_V) { state.acctOrg = state.acctOrg || {}; state.acctLog = state.acctLog || []; state.dlog = state.dlog || {}; state.spans = state.spans || {}; return state; }
  if (state.v !== 1) return newState();
  for (const rec of Object.values(state.files || {})) { rec.replay = rec.off || 0; rec.off = 0; rec.mtime = 0; }
  state.acctOrg = {}; state.acctLog = []; state.dlog = {}; state.spans = {};
  state.v = STATE_V;
  return state;
}

// A line typed by a person (not a tool result, reminder, subagent or auto message).
function isHumanPrompt(j) {
  if (j.type !== 'user' || j.isMeta || j.isSidechain || j.isCompactSummary || j.isVisibleInTranscriptOnly) return false;
  const o = j.origin && typeof j.origin === 'object' ? j.origin.kind : j.origin;
  if (o) return o === 'human';
  const c = j.message && j.message.content;
  let first = '';
  if (typeof c === 'string') first = c;
  else if (Array.isArray(c)) {
    if (c.some((x) => x && x.type === 'tool_result')) return false;
    const t = c.find((x) => x && x.type === 'text');
    if (!t && !c.some((x) => x && x.type === 'image')) return false;
    first = t ? String(t.text || '') : 'image';
  } else return false;
  first = first.trimStart();
  if (first.startsWith('<command-name>')) return true;          // a slash command the person typed
  if (first.startsWith('<') || first.startsWith('[Request interrupted')) return false;
  return first.length > 0;
}

function dayKey(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return null;
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function sumUsage(u) {
  if (!u || typeof u !== 'object') return { i: 0, o: 0, cw: 0, cr: 0, c5: 0 };
  const m5 = (x) => (x && x.cache_creation && x.cache_creation.ephemeral_5m_input_tokens) || 0;   // cheaper 5-minute cache writes
  const top = {
    c5: m5(u), i: u.input_tokens || 0, o: u.output_tokens || 0,
    cw: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0,
  };
  if (Array.isArray(u.iterations) && u.iterations.length) {
    const it = { i: 0, o: 0, cw: 0, cr: 0, c5: 0 };
    for (const x of u.iterations) {
      it.c5 += m5(x);
      it.i += x.input_tokens || 0; it.o += x.output_tokens || 0;
      it.cw += x.cache_creation_input_tokens || 0; it.cr += x.cache_read_input_tokens || 0;
    }
    return { i: Math.max(top.i, it.i), o: Math.max(top.o, it.o), cw: Math.max(top.cw, it.cw), cr: Math.max(top.cr, it.cr), c5: Math.max(top.c5, it.c5) };
  }
  return top;
}

function sourceOf(entrypoint) {
  const e = String(entrypoint || '');
  if (!e) return null;
  if (e === 'claude-desktop') return 'desktop';
  if (e === 'cli') return 'cli';
  if (e.startsWith('sdk')) return 'sdk';
  return e.slice(0, 30);
}

function sessionIdFromPath(file) {
  const parts = file.split(/[\\/]/);
  const i = parts.lastIndexOf('subagents');
  if (i > 0) return parts[i - 1];
  return path.basename(file, '.jsonl');
}

async function walkJsonl(dir, out = []) {
  let ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walkJsonl(p, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

async function readJson(p) {
  try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch { return null; }
}

class Collector {
  constructor(state, opts = {}) {
    this.s = migrate(state);
    this.oauthState = 'off';
    this.opts = { oauthLimits: true, ...opts };
    this.account = null;
    this._acctMtime = 0;
    this._lastOauth = 0;
    this.lastOauthError = null;
    this.roots = [];
    this.lastScan = null;
    this.desktop = null;          // account signed in in the Claude desktop app
    this.idleMs = 0;
    this.web = null;              // claude.ai is in front in a browser right now
    this.dlog = new DesktopLog(this.s.dlog);
  }

  // remembers when the terminal's account changed, so older lines keep the account of their time
  noteAccount() {
    const u = this.account && this.account.uuid, l = this.s.acctLog;
    if (u && (!l.length || l[l.length - 1].a !== u)) { l.push({ t: l.length ? Date.now() : 0, a: u }); if (l.length > 50) l.shift(); }
  }
  accountAt(ts) {
    const t = Date.parse(ts), l = this.s.acctLog;
    for (let i = l.length - 1; i >= 0; i--) if (l[i].t <= t) return l[i].a;
    return (this.account && this.account.uuid) || null;
  }
  // whose usage is this: the desktop app knows the account of its sessions, the terminal uses its own sign-in
  accountFor(sid, ts) { return (this.s.dmeta[sid] && this.s.dmeta[sid].a) || this.accountAt(ts); }

  // ---------------- account ----------------
  async readAccount() {
    const p = paths.claudeJsonPath();
    try {
      const st = await fsp.stat(p);
      const j = st.mtimeMs === this._acctMtime && this.account && this._acctOk ? null : await readJson(p);
      if (!j) throw null;                                  // unchanged (or being written right now)
      this._acctOk = true;
      this._acctMtime = st.mtimeMs;
      const o = j && j.oauthAccount;
      this.account = o && o.accountUuid ? {
        uuid: o.accountUuid, email: o.emailAddress || null, name: o.displayName || o.fullName || null,
        org: o.organizationUuid || null, org_name: o.organizationName || null,
        tier: o.organizationRateLimitTier || o.userRateLimitTier || null, billing: o.billingType || null,
      } : null;
    } catch { /* no CLI config */ }
    this.noteAccount();
    this.desktop = null;
    let newest = 0;
    for (const r of this.roots) {
      const f = path.join(r, 'config.json');
      let m = 0; try { m = (await fsp.stat(f)).mtimeMs; } catch { continue; }
      if (m <= newest) continue;
      const c = await readJson(f);
      if (c && c.lastKnownAccountUuid) { newest = m; this.desktop = { uuid: c.lastKnownAccountUuid, org: this.s.acctOrg[c.lastKnownAccountUuid] || c.lastActiveOrgUuid || null }; }
    }
    // desktop app might know the account even when ~/.claude.json is absent
    if (!this.account && this.desktop) this.account = { ...this.desktop };
    return this.account;
  }

  // ---------------- desktop session metadata ----------------
  async readDesktopSessions() {
    const changed = [];
    for (const root of this.roots) {
      const base = path.join(root, 'claude-code-sessions');
      let accts = [];
      try { accts = await fsp.readdir(base, { withFileTypes: true }); } catch { continue; }
      for (const a of accts) {
        if (!a.isDirectory()) continue;
        let orgs = [];
        try { orgs = await fsp.readdir(path.join(base, a.name), { withFileTypes: true }); } catch { continue; }
        for (const o of orgs) {
          if (!o.isDirectory()) continue;
          const dir = path.join(base, a.name, o.name);
          this.s.acctOrg[a.name] = o.name;
          let files = [];
          try { files = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
          for (const f of files) {
            if (!f.isFile() || !f.name.endsWith('.json') || f.name.startsWith('deleted_') || f.name === 'scheduled-tasks.json') continue;
            const fp = path.join(dir, f.name);
            let st;
            try { st = await fsp.stat(fp); } catch { continue; }
            if (this.s.dfiles[fp] === st.mtimeMs) continue;
            const j = await readJson(fp);
            if (!j || !j.sessionId) continue;
            this.s.dfiles[fp] = st.mtimeMs;
            const kind = String(j.sessionId).startsWith('local_') ? 'local' : 'cloud';
            const meta = {
              dsid: j.sessionId, title: null, tsrc: null,   // chat titles are not kept
              cwd: j.cwd || j.originCwd || null, m: j.model || null,
              c: j.createdAt || null, l: j.lastActivityAt || j.lastTurnEdgeAt || null,
              arch: !!j.isArchived, a: a.name, org: o.name, kind,
            };
            const ids = new Set([j.cliSessionId || j.sessionId]);
            for (const p of j.priorCliSessionIds || []) if (typeof p === 'string') ids.add(p);
            for (const id of ids) { this.s.dmeta[id] = meta; changed.push(id); }
          }
        }
      }
    }
    return changed;
  }

  // ---------------- transcripts ----------------
  async scanTranscripts(out) {
    const files = await walkJsonl(paths.projectsDir());
    const live = new Set(files);
    for (const f of Object.keys(this.s.files)) if (!live.has(f)) delete this.s.files[f];
    for (const file of files) {
      let st;
      try { st = await fsp.stat(file); } catch { continue; }
      let rec = this.s.files[file];
      if (!rec) rec = this.s.files[file] = { off: 0, size: 0, mtime: 0 };
      if (st.size < rec.off) rec.off = 0; // file was rewritten: re-read (server dedupes)
      if (rec.replay && st.size < rec.replay) delete rec.replay;
      if (st.size === rec.off && st.mtimeMs === rec.mtime) continue;
      await this.readFileFrom(file, rec, st.size, out);
      rec.size = st.size; rec.mtime = st.mtimeMs;
    }
  }

  async readFileFrom(file, rec, size, out) {
    const fileSid = sessionIdFromPath(file);
    let fh;
    try { fh = await fsp.open(file, 'r'); } catch { return; }
    try {
      let pos = rec.off;
      let carry = null;
      while (pos < size) {
        const len = Math.min(CHUNK, size - pos);
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await fh.read(buf, 0, len, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        let data = buf.subarray(0, bytesRead);
        if (carry) { data = Buffer.concat([carry, data]); carry = null; }
        const base = pos - data.length;             // file offset of data[0]
        let start = 0;
        for (let nl = data.indexOf(0x0a); nl >= 0; nl = data.indexOf(0x0a, start)) {
          // lines that were already uploaded before v2 only contribute prompt times
          const promptsOnly = rec.replay > 0 && base + start < rec.replay;
          if (nl - start >= 20) this.handleLine(data.toString('utf8', start, nl), fileSid, out, promptsOnly);
          start = nl + 1;
        }
        if (start < data.length) carry = Buffer.from(data.subarray(start));
        rec.off = pos - (carry ? carry.length : 0);
        if (rec.replay && rec.off >= rec.replay) delete rec.replay;
      }
    } finally {
      await fh.close();
    }
  }

  txSession(sid) {
    let t = this.s.tx[sid];
    if (!t) t = this.s.tx[sid] = { cwd: null, src: null, title: null, tsrc: null, first: null, last: null, m: null, a: null };
    return t;
  }

  handleLine(line, fileSid, out, promptsOnly) {
    if (line.length < 20) return;
    if (line.includes('"type":"user"') && !line.includes('"tool_use_id"')) {
      let u;
      try { u = JSON.parse(line); } catch { return; }
      if (!u.timestamp || !u.uuid || !isHumanPrompt(u)) return;
      const sid = u.sessionId || fileSid;
      const acct = this.accountFor(sid, u.timestamp);
      const rec = { id: u.uuid, a: acct, s: sid, t: u.timestamp, src: sourceOf(u.entrypoint) };
      // text only from the moment the admin switched prompt text on
      if (this.opts.textSince && Date.parse(u.timestamp) >= this.opts.textSince) rec.x = promptText(u);
      out.prompts.push(rec);
      this.used(acct, u.timestamp);
      return;
    }
    if (promptsOnly) return;
    const isAsst = line.includes('"type":"assistant"');
    const isTitle = false;   // chat titles are not collected
    const isQuota = !isAsst && !isTitle && line.includes('"quotaLimits"');
    if (!isAsst && !isTitle && !isQuota) return;
    let j;
    try { j = JSON.parse(line); } catch { return; }
    const sid = j.sessionId || fileSid;

    if (isTitle) {
      const t = this.txSession(sid);
      if (j.type === 'custom-title' && j.customTitle) { t.title = String(j.customTitle).slice(0, 300); t.tsrc = 'custom'; }
      else if (j.type === 'ai-title' && (j.title || j.aiTitle) && t.tsrc !== 'custom') { t.title = String(j.title || j.aiTitle).slice(0, 300); t.tsrc = 'ai'; }
      else if (j.type === 'summary' && j.summary && !t.tsrc) { t.title = String(j.summary).slice(0, 300); t.tsrc = 'summary'; }
      else if (j.type === 'agent-name' && j.agentName && !t.title) { t.title = String(j.agentName).slice(0, 300); t.tsrc = 'agent'; }
      return;
    }

    const acct = this.accountFor(sid, j.timestamp);

    if (j.quotaLimits && j.quotaLimits.status === 'rejected' && j.uuid && !this.s.hitsSeen[j.uuid]) {
      this.s.hitsSeen[j.uuid] = 1;
      out.hits.push({
        id: j.uuid, a: acct, s: sid, t: j.timestamp,
        type: j.quotaLimits.rateLimitType || null,
        reset: j.quotaLimits.resetsAt ? String(j.quotaLimits.resetsAt * 1000) : null,
        status: j.quotaLimits.status,
      });
    }
    if (j.type !== 'assistant' || j.isApiErrorMessage) return;
    const m = j.message || {};
    if (!m.model || m.model === '<synthetic>') return;
    const u = sumUsage(m.usage);
    const total = u.i + u.o + u.cw + u.cr;
    if (!total || !j.timestamp) return;

    const t = this.txSession(sid);
    if (j.cwd && !t.cwd) t.cwd = j.cwd;
    if (j.entrypoint) t.src = sourceOf(j.entrypoint);
    if (!t.first || j.timestamp < t.first) t.first = j.timestamp;
    if (!t.last || j.timestamp > t.last) { t.last = j.timestamp; t.m = m.model; }
    t.a = acct;

    const id = m.id || j.requestId || j.uuid;
    if (!id) return;
    const prevArr = this.s.recent[id];
    const before = prevArr ? { i: prevArr[0], o: prevArr[1], cw: prevArr[2], cr: prevArr[3] } : null;
    if (before && before.i + before.o + before.cw + before.cr >= total) return;
    // local stats (delta only)
    const day = dayKey(j.timestamp);
    if (day) {
      const d = (this.s.stats[day] = this.s.stats[day] || {});
      const r = (d[m.model] = d[m.model] || { n: 0, i: 0, o: 0, cw: 0, cr: 0, cost: 0 });
      if (!before) r.n += 1;
      for (const k of ['i', 'o', 'cw', 'cr']) r[k] += u[k] - (before ? before[k] : 0);
      r.cost += costOf(m.model, u) - (before ? costOf(m.model, before) : 0);
    }
    this.s.recent[id] = [u.i, u.o, u.cw, u.cr];
    out.events.push({ id, a: acct, s: sid, m: m.model, t: j.timestamp, i: u.i, o: u.o, cw: u.cw, cr: u.cr, c5: u.c5 || undefined, sc: !!j.isSidechain, src: t.src });
  }

  used(a, ts) { const t = Date.parse(ts); if (a && t > (this._used ? this._used.t : 0)) this._used = { a, t }; }
  // the Claude account this laptop is using now (the terminal and the desktop app can differ)
  accountNow() {
    const u = this._used && Date.now() - this._used.t < 7 * 864e5 ? this._used.a : (this.desktop || this.account || {}).uuid;
    if (!u) return null;
    const org = this.s.acctOrg[u] || (this.account && this.account.uuid === u && this.account.org) || (this.desktop && this.desktop.uuid === u && this.desktop.org) || null;
    return { uuid: u, org };
  }

  // ---------------- cloud sessions ----------------
  readCloud(out) {
    const acctOf = (org) => Object.keys(this.s.acctOrg).find((a) => this.s.acctOrg[a] === org)
      || (this.desktop && this.desktop.org === org ? this.desktop.uuid : this.account && this.account.org === org ? this.account.uuid : null);
    const send = (sp) => {
      const prev = this.s.spans[sp.id];
      if (prev && (sp.open ? sp.to - prev < 60e3 : sp.to <= prev)) return;      // grows: once a minute is enough
      this.s.spans[sp.id] = sp.to;
      const a = acctOf(sp.org);
      out.cloud.push({ id: sp.id, a, org: sp.org, s: sp.s, k: sp.k, f: String(sp.from), t: String(sp.to) });
      if (sp.k === 'cloud') this.used(a, new Date(sp.to).toISOString());
    };
    try { for (const sp of this.dlog.scan(this.idleMs)) send(sp); } catch (e) { this.cloudError = String(e.message || e).slice(0, 200); }
    // claude.ai/code or a chat in front in a browser: only THAT it was open, never what
    const now = Date.now(), w = this.s.webSpan;
    if (this.web && now - this.web < 45e3 && this.idleMs < 5 * 60e3) {
      if (!w || now - w.to > 3 * 60e3) this.s.webSpan = { from: now, to: now }; else w.to = now;
      const x = this.s.webSpan, d = this.desktop || this.account || {};
      if (x.to - x.from >= 20e3) send({ id: 'web' + (this.opts.deviceKey || '') + x.from, s: null, org: d.org || null, k: 'web', from: x.from, to: x.to, open: true });
    }
    const keys = Object.keys(this.s.spans);
    if (keys.length > 3000) for (const k of keys.slice(0, keys.length - 3000)) delete this.s.spans[k];
  }

  // ---------------- limits ----------------
  async readLimits(out) {
    const now = Date.now();
    // desktop app keeps its own plan-usage samples
    for (const root of this.roots) {
      const h = await readJson(path.join(root, 'plan-usage-history.json'));
      if (!h || !Array.isArray(h.samples)) continue;
      const latest = {};
      for (const smp of h.samples) if (smp && smp.org && (!latest[smp.org] || smp.t > latest[smp.org].t)) latest[smp.org] = smp;
      for (const org of Object.keys(latest)) {
        const smp = latest[org];
        const buckets = {};
        const names = { fh: 'five_hour', sd: 'seven_day' };
        for (const [k, v] of Object.entries(smp.u || {})) if (typeof v === 'number') buckets[names[k] || k] = { pct: v };
        if (!Object.keys(buckets).length) continue;
        this.pushLimit(out, { org, source: 'desktop', t: String(smp.t), buckets });
      }
    }
    // live reading from Anthropic (same data Claude shows in Settings → Usage)
    if (this.opts.oauthLimits && now - this._lastOauth >= OAUTH_EVERY_MS) {
      this._lastOauth = now;
      try {
        const lim = await this.fetchOauthUsage();
        if (lim) { this.pushLimit(out, lim); this.oauthState = 'ok'; }
        this.lastOauthError = null;
      } catch (e) {
        this.lastOauthError = String(e.message || e).slice(0, 200);
        this.oauthState = /expired/i.test(this.lastOauthError) ? 'expired' : 'error';
      }
    } else if (!this.opts.oauthLimits) this.oauthState = 'off';
  }

  pushLimit(out, lim) {
    const key = lim.org + '|' + lim.source;
    const sig = JSON.stringify(lim.buckets);
    if (this.s.sentLimits[key] === sig && lim.source !== 'oauth') return;
    this.s.sentLimits[key] = sig;
    // the desktop file can hold readings of several accounts: name the account that owns this org
    if (this.account && this.account.org === lim.org) lim.account = this.account.uuid;
    else lim.account = Object.keys(this.s.acctOrg).find((a) => this.s.acctOrg[a] === lim.org) || null;
    out.limits.push(lim);
  }

  async fetchOauthUsage() {
    const cred = await readJson(paths.credentialsPath());
    const o = cred && cred.claudeAiOauth;
    // macOS keeps the Claude Code sign-in in the Keychain; we never read the Keychain
    if (!o || !o.accessToken) { this.oauthState = process.platform === 'darwin' ? 'keychain' : 'no-login'; return null; }
    if (o.expiresAt && o.expiresAt < Date.now()) throw new Error('Claude sign-in token expired (open Claude once to refresh)');
    // We never refresh the token ourselves — that could sign Claude out.
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
        headers: { Authorization: 'Bearer ' + o.accessToken, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'claude-usage-tracker' },
        signal: ctl.signal,
      });
      if (r.status === 401) throw new Error('Claude Code sign-in expired (run claude once in a terminal)');
      if (!r.ok) throw new Error('usage endpoint HTTP ' + r.status);
      const j = await r.json();
      const buckets = {};
      for (const [k, v] of Object.entries(j || {})) {
        if (v && typeof v === 'object' && typeof v.utilization === 'number') buckets[k] = { pct: v.utilization, resets_at: v.resets_at || null };
      }
      const org = (this.account && this.account.org) || null;
      if (!org || !Object.keys(buckets).length) { this.oauthState = 'no-data'; return null; }
      return { org, source: 'oauth', t: String(Date.now()), buckets };
    } finally { clearTimeout(timer); }
  }

  // ---------------- sessions to send ----------------
  buildSessions(out) {
    const ids = new Set([...Object.keys(this.s.tx), ...Object.keys(this.s.dmeta)]);
    for (const id of ids) {
      const t = this.s.tx[id];
      const d = this.s.dmeta[id];
      const cwd = (d && d.cwd) || (t && t.cwd) || null;
      const rec = {
        id,
        a: (d && d.a) || (t && t.a) || (this.account && this.account.uuid) || null,
        dsid: d ? d.dsid : null,
        title: null,   // chat titles are not uploaded
        tsrc: null,
        project: cwd ? path.basename(cwd) : null,
        cwd,
        src: (t && t.src) || (d ? 'desktop' : null),
        kind: d ? d.kind : 'local',
        m: (t && t.m) || (d && d.m) || null,
        arch: d ? d.arch : null,
        c: d && d.c ? String(d.c) : (t && t.first) || null,
        l: maxTs(d && d.l ? new Date(d.l).toISOString() : null, t && t.last),
      };
      if (!rec.c && !rec.l) continue;
      const sig = JSON.stringify(rec);
      if (this.s.sentSessions[id] === sig) continue;
      this.s.sentSessions[id] = sig;
      out.sessions.push(rec);
    }
  }

  trim() {
    const keys = Object.keys(this.s.recent);
    if (keys.length > RECENT_MAX) {
      for (const k of keys.slice(0, keys.length - RECENT_MAX)) delete this.s.recent[k];
    }
    const days = Object.keys(this.s.stats).sort();
    for (const d of days.slice(0, Math.max(0, days.length - STATS_DAYS))) delete this.s.stats[d];
    const hk = Object.keys(this.s.hitsSeen);
    if (hk.length > 2000) for (const k of hk.slice(0, hk.length - 2000)) delete this.s.hitsSeen[k];
  }

  // One collection pass. Returns new records to upload.
  async tick() {
    this.roots = paths.desktopRoots();
    const out = { events: [], sessions: [], hits: [], limits: [], prompts: [], cloud: [] };
    await this.readAccount();
    await this.readDesktopSessions();
    await this.scanTranscripts(out);
    this.buildSessions(out);
    this.readCloud(out);
    await this.readLimits(out);
    this.trim();
    this.lastScan = Date.now();
    return out;
  }

  summary() {
    const today = dayKey(Date.now());
    return {
      account: this.account,
      accountNow: this.accountNow(),
      roots: this.roots,
      projectsDir: paths.projectsDir(),
      files: Object.keys(this.s.files).length,
      sessions: Object.keys(this.s.tx).length,
      today: this.s.stats[today] || {},
      stats: this.s.stats,
      oauthError: this.lastOauthError,
      oauthState: this.oauthState,
      claudeAt: Object.values(this.s.files).reduce((a, r) => Math.max(a, r.mtime || 0), 0) || null,
    };
  }
}

function maxTs(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return a > b ? a : b;
}

module.exports = { Collector, newState, sumUsage };
