'use strict';
/* global Chart */
const bridge = window.api;
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const PALETTE_PEOPLE = {
  teal: ['#14a38b', '#f07c2a', '#2f6fd6', '#6cc77f', '#e0b03a', '#8a5cf6', '#0b6e7a', '#e0582c', '#4598e6', '#3c9d5d', '#c75a12', '#1c5aa8'],
  crimson: ['#b0153a', '#66771f', '#2f5d7c', '#c98a12', '#7b3f6e', '#3e7f6b', '#e0607e', '#9aae45', '#5a6270', '#a0522d', '#45520f', '#7a0c26'],
  ocean: ['#1f7fe0', '#f4a62a', '#13a3b3', '#7b8cff', '#e5484d', '#34c38f', '#0d4fa0', '#f07c2a', '#5cc8ff', '#8a5cf6', '#12927a', '#b0782a'],
  sunset: ['#ed6b2f', '#7b2ea5', '#d9365f', '#f6b04a', '#5b3cc4', '#e85d9a', '#b8481e', '#9d7bff', '#c2358f', '#f08a24', '#4b2a86', '#ff7a8a'],
  royal: ['#6a3fe0', '#e0a32a', '#a21caf', '#3f8fe0', '#d0761a', '#7e4ae0', '#1fa38b', '#d6336c', '#c4a1ff', '#9a6a0c', '#3f3fbf', '#e879f9'],
  graphite: ['#79b31f', '#2b86c5', '#e3a325', '#e5484d', '#8a96a6', '#5f9a17', '#7dd3fc', '#c75a12', '#4a5360', '#b5e86b', '#1c5aa8', '#a3aab2'],
};
const COLORS = new Proxy([], { get: (_, k) => (PALETTE_PEOPLE[document.documentElement.dataset.theme] || PALETTE_PEOPLE.sunset)[k] });
const PALETTE_MODELS = {
  crimson: { fable: '#b0153a', mythos: '#7a0c26', opus: '#66771f', sonnet: '#2f5d7c', haiku: '#c98a12' },
  teal: { fable: '#f07c2a', mythos: '#c75a12', opus: '#1f9e8f', sonnet: '#2f6fd6', haiku: '#5bb36b' },
  ocean: { fable: '#f4a62a', mythos: '#d9822b', opus: '#1f7fe0', sonnet: '#13a3b3', haiku: '#7b8cff' },
  sunset: { fable: '#7b2ea5', mythos: '#5b2a86', opus: '#ed6b2f', sonnet: '#d9365f', haiku: '#f6b04a' },
  royal: { fable: '#e0a32a', mythos: '#c98a12', opus: '#6a3fe0', sonnet: '#a21caf', haiku: '#3f8fe0' },
  graphite: { fable: '#e5484d', mythos: '#b5303b', opus: '#79b31f', sonnet: '#2b86c5', haiku: '#e3a325' },
};
const PALETTES = [
  { id: 'teal', name: 'Teal & green', sw: 'linear-gradient(135deg, #4cbf6f, #179283 50%, #0b4466)' },
  { id: 'ocean', name: 'Ocean blue', sw: 'linear-gradient(135deg, #38bdf8, #1d6fd1 50%, #141f55)' },
  { id: 'sunset', name: 'Sunset', sw: 'linear-gradient(135deg, #ffb347, #ff6a5c 40%, #c2358f 70%, #5b2a86)' },
  { id: 'royal', name: 'Royal purple & gold', sw: 'linear-gradient(135deg, #f6c453, #8b5cf6 40%, #2f1d74)' },
  { id: 'crimson', name: 'Crimson, olive & white', sw: 'linear-gradient(135deg, #b0233f, #6e0c24 45%, #4b5a16)' },
  { id: 'graphite', name: 'Graphite & lime', sw: 'linear-gradient(135deg, #c6f36b, #4b5563 40%, #0e0f11)' },
];
const MODEL_COLORS = new Proxy({}, { get: (_, k) => (PALETTE_MODELS[document.documentElement.dataset.theme] || PALETTE_MODELS.sunset)[k] });
const REFRESH_MS = 10000;

const S = {
  st: null, tab: 'overview', range: localGet('range', 'today'), metric: localGet('metric', 'cost'),
  account: localGet('account', ''), data: null, charts: {}, inflight: false, lastOk: null, lastErr: null,
  weekAnchor: Number(localGet('weekAnchor', '0')) || null, view: null,
};

function localGet(k, d) { try { return localStorage.getItem('cut.' + k) ?? d; } catch { return d; } }
function localSet(k, v) { try { localStorage.setItem('cut.' + k, v); } catch { /* ignore */ } }
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

// theme: light (white) by default, dark, or follow Windows
// Sunset is the default
S.theme = localGet('palette', 'sunset');
if (!PALETTES.some((x) => x.id === S.theme)) S.theme = 'sunset';
const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = S.theme;
  if (document.documentElement.dataset.theme === t) return;
  document.documentElement.dataset.theme = t;
  for (const c of Object.values(S.charts || {})) c.destroy();
  S.charts = {};
  if (S.data) renderAll();
}
applyTheme();
darkMq.addEventListener('change', applyTheme);

// office hours (used to flag night / weekend use)
S.work = { start: Number(localGet('workStart', '9')), end: Number(localGet('workEnd', '18')), offDays: localGet('offDays', '0').split(',').filter((x) => x !== '').map(Number) };
function isOffHour(h) {
  const { start, end } = S.work;
  return start <= end ? h < start || h >= end : h >= end && h < start;
}
function isOffTime(ts) {
  const d = new Date(typeof ts === 'number' ? ts : Date.parse(ts));
  return S.work.offDays.includes(d.getDay()) || isOffHour(d.getHours());
}
const hourLabel = (h) => (h === 0 ? '12a' : h < 12 ? h + 'a' : h === 12 ? '12p' : (h - 12) + 'p');
const offPill = '<span class="pill off" title="Outside office hours (Settings)">off-hours</span>';

// ---------------- formatting ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmtTok(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'K';
  return String(Math.round(n));
}
function fmtCost(n) {
  n = Number(n) || 0;
  return '$' + n.toLocaleString(undefined, { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 });
}
// usage is weighted by model price internally; shown as % of a weekly limit
function fmtLimit(w, rate) {
  w = Number(w) || 0;
  if (rate == null) rate = S.limitRate;
  if (rate == null) return S.metricTotal ? fmtPct((w / S.metricTotal) * 100) + ' of period' : '—';
  return fmtSmall(w * rate);
}
function fmtSmall(x) {
  x = Number(x) || 0;
  if (!x) return '0%';
  if (x < 0.01) return '<0.01%';
  return (x < 1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : String(Math.round(x))) + '%';
}
const fmtMetric = (n) => (S.metric === 'cost' ? fmtLimit(n) : fmtTok(n));
const metricOf = (r) => Number(S.metric === 'cost' ? r.cost : r.tokens) || 0;
function fmtPct(p) { return (p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)) + '%'; }
function fmtAgo(ts) {
  if (!ts) return 'never';
  const t = typeof ts === 'number' ? ts : Date.parse(ts);
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}
function fmtDT(ts) {
  if (!ts) return '—';
  const d = new Date(typeof ts === 'number' ? ts : Date.parse(ts));
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function fmtTime(ts, sec) {
  return new Date(typeof ts === 'number' ? ts : Date.parse(ts)).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: sec ? '2-digit' : undefined });
}
function fmtDay(ts) {
  return new Date(typeof ts === 'number' ? ts : Date.parse(ts)).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtDur(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return s + 's';
  if (s < 3600) return Math.round(s / 60) + 'm';
  return Math.floor(s / 3600) + 'h ' + Math.round((s % 3600) / 60) + 'm';
}
function fmtIn(ts) {
  if (!ts) return '';
  const s = Math.round((Date.parse(ts) - Date.now()) / 1000);
  if (isNaN(s)) return '';
  if (s <= 0) return 'resets now';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return 'resets in ' + (d ? d + 'd ' + h + 'h' : h ? h + 'h ' + m + 'm' : m + 'm');
}
function modelLabel(m) {
  const mm = String(m || '').match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
  if (mm) return mm[1][0].toUpperCase() + mm[1].slice(1) + ' ' + mm[2] + (mm[3] ? '.' + mm[3] : '');
  return m || 'unknown';
}
function modelFamily(m) {
  const f = String(m || '').match(/claude-([a-z]+)/);
  return f ? f[1] : 'other';
}
const isFable = (m) => /claude-(fable|mythos)/.test(String(m || ''));
const pill = (m) => `<span class="pill ${esc(modelFamily(m) === 'mythos' ? 'fable' : modelFamily(m))}">${esc(modelLabel(m))}</span>`;
function typeLabel(src, kind) {
  if (kind === 'cloud') return 'Desktop · Cloud';
  if (src === 'desktop') return 'Desktop · Local';
  if (src === 'cli') return 'Terminal (CLI)';
  if (src === 'sdk') return 'SDK / script';
  return src || '—';
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2600);
}
function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }

// ---------------- views ----------------
function show(view) {
  S.view = view;
  for (const v of ['setup', 'employee', 'admin']) $('#view-' + v).classList.toggle('hidden', v !== view);
}

async function boot() {
  S.st = await bridge.state();
  route();
  bridge.onAgentStatus((s) => { if (S.st) S.st.agent = s; renderLocal(); if (S.view === 'setup') renderJoin(); });
  if (bridge.onStateChanged) bridge.onStateChanged(async () => {
    const was = S.st && S.st.configured;
    S.st = await bridge.state();
    if (!was && S.st.configured) toast('Approved — this laptop is now connected');
    route();
  });
  setInterval(() => { if (S.view === 'setup' && S.st && S.st.join) renderJoin(); }, 15000);
  setInterval(() => { updateLive(); }, 1000);
  setInterval(() => { if (S.view === 'admin') refresh(false); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.view === 'admin') refresh(false); });
}

const isMac = () => S.st && S.st.platform === 'darwin';
function guardText(g) {
  if (!g || !g.checked_at) return 'checking…';
  const wd = { machine: 'watchdog installed for all users (cannot be removed without admin)', user: 'watchdog installed for this user', dev: 'dev mode (no watchdog)', missing: 'watchdog missing', disabled: 'watchdog disabled' }[g.watchdog] || String(g.watchdog);
  return `${g.autostart ? (S.st && S.st.platform === 'win32' ? 'starts with Windows' : 'starts at login') : 'auto-start OFF'} · ${wd} · ${g.backup ? 'setup backed up' : 'no backup'}`;
}
function guardBadge(g) {
  if (!g || !g.checked_at) return '<span class="pill">unknown</span>';
  if (g.watchdog === 'machine' && g.autostart) return '<span class="pill good" title="' + esc(guardText(g)) + '">protected</span>';
  if ((g.watchdog === 'user' || g.watchdog === 'machine') && g.autostart !== false) return '<span class="pill warn" title="' + esc(guardText(g)) + '">user-level</span>';
  return '<span class="pill bad" title="' + esc(guardText(g)) + '">weak</span>';
}

function route() {
  const st = S.st;
  if (st.admin) { show('admin'); selectTab(S.tab); refresh(true); renderSettings(); }
  else if (st.configured) { show('employee'); renderLocal(); lockSetup(); }
  else { show('setup'); renderJoin(); lockSetup(); }
  if (st.serverUrl && !$('#adm-url').value) $('#adm-url').value = st.serverUrl;
}

// ---------------- setup: join the team ----------------
const JOIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="8" r="3.5"/><path d="M3.5 19.5c.9-3.6 3.5-5.5 6.5-5.5 1.6 0 3 .5 4.2 1.4"/><path d="M18 13v6M15 16h6"/></svg>';
function renderJoin() {
  const el = $('#join-card');
  if (!el || !S.st) return;
  const st = S.st, j = st.join, a = st.agent;
  const privacy = '<p class="muted small fine">Your admin can see your Claude Code prompts, times, models and token counts, and when a cloud session was open. What Claude answers is never uploaded.</p>';
  const codeBox = `<details class="alt" ${st.team ? '' : 'open'}><summary>I have a setup code from the admin</summary>
      <label>Setup code<textarea id="setup-code" rows="3" placeholder="CUT1.eyJ1Ijoi…" spellcheck="false"></textarea></label>
      <button class="btn" id="btn-apply-code">Connect with code</button><p class="err" id="setup-code-err"></p></details>`;
  if (j && j.status === 'pending') {
    el.innerHTML = `<div class="wait">
        <div class="orb"><span></span></div>
        <h2>Waiting for approval</h2>
        <p>Request sent as <b>${esc(j.name)}</b> ${esc(fmtAgo(j.at))}. Your admin approves it in <b>Team &amp; devices</b> and this laptop connects by itself — you can close this window.</p>
        <div class="row"><button class="btn" id="btn-join-check">Check now</button><button class="btn danger" id="btn-join-cancel">Cancel request</button></div>
      </div>${privacy}`;
    $('#btn-join-check').onclick = async () => { S.st = await bridge.checkJoin(); route(); };
    $('#btn-join-cancel').onclick = async () => { S.st = await bridge.cancelJoin(); renderJoin(); };
    return;
  }
  const removed = a && a.revoked;
  const msg = j && j.status === 'rejected' ? '<div class="notice bad">Your last request was not approved. Check your name and ask again, or talk to your admin.</div>'
    : j && (j.status === 'removed' || j.status === 'unknown') ? '<div class="notice bad">Your request is no longer on the server. Please send it again.</div>'
      : removed ? '<div class="notice bad">This laptop was removed by the admin. Send a new request below to connect it again — all history is uploaded again automatically.</div>' : '';
  el.innerHTML = `<div class="join-top"><div class="join-ico">${JOIN_ICON}</div><div><h2>Join your team</h2>
      <p class="muted">${st.team ? 'Type your name and send a request. When your admin approves it, this laptop connects by itself.' : 'Paste the team code your admin shared, then type your name.'}</p></div></div>
    ${msg}
    ${st.team ? '' : '<label>Team code<input id="team-code" placeholder="CUTTEAM.…" spellcheck="false" /></label>'}
    <label>Your name<input id="join-name" placeholder="e.g. Ali Raza" value="${esc((j && j.name) || st.deviceName || '')}" /></label>
    <button class="btn primary big" id="btn-join">Request access</button>
    <p class="err" id="join-err"></p>
    ${codeBox}${privacy}`;
  $('#btn-join').onclick = async () => {
    const btn = $('#btn-join');
    $('#join-err').textContent = '';
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      if (!S.st.team) S.st = await bridge.setTeamCode($('#team-code').value);
      S.st = await bridge.requestJoin($('#join-name').value);
      toast('Request sent to your admin');
      renderJoin();
    } catch (e) { $('#join-err').textContent = e.message; btn.disabled = false; btn.textContent = 'Request access'; }
  };
  $('#join-name').onkeydown = (e) => { if (e.key === 'Enter') $('#btn-join').click(); };
  $('#btn-apply-code').onclick = async () => {
    const btn = $('#btn-apply-code');
    $('#setup-code-err').textContent = '';
    btn.disabled = true; btn.textContent = 'Connecting…';
    try { S.st = await bridge.applySetupCode($('#setup-code').value); toast('Connected. Tracking started.'); route(); }
    catch (e) { $('#setup-code-err').textContent = e.message; btn.disabled = false; btn.textContent = 'Connect with code'; }
  };
}
$('#btn-admin-login').onclick = async () => {
  const btn = $('#btn-admin-login');
  $('#adm-err').textContent = '';
  btn.disabled = true; btn.textContent = 'Signing in…';
  try {
    S.st = await bridge.adminSignIn({ serverUrl: $('#adm-url').value, publicKey: $('#adm-key').value.trim(), email: $('#adm-email').value, password: $('#adm-pass').value });
    $('#adm-pass').value = '';
    route();
  } catch (e) {
    $('#adm-err').textContent = /not authorized/i.test(e.message)
      ? 'Signed in, but this user is not an admin yet. Run the "insert into public.admins" line from schema.sql in Supabase.'
      : e.message;
  } finally { btn.disabled = false; btn.textContent = 'Sign in'; }
};
$('#emp-admin-link').onclick = (e) => { e.preventDefault(); show('setup'); renderJoin(); lockSetup(); };
// a connected employee laptop cannot be re-pointed or disconnected without the admin
function lockSetup() {
  const locked = !!(S.st && S.st.locked) && !(S.st.agent && S.st.agent.revoked);
  $('#join-card').classList.toggle('hidden', locked);
  $('#setup-back').classList.toggle('hidden', !locked);
}
$('#setup-back-link').onclick = (e) => { e.preventDefault(); route(); };
document.addEventListener('click', (e) => {
  if (e.target.closest('.new-code-link')) { e.preventDefault(); show('setup'); renderJoin(); lockSetup(); }
});

// ---------------- admin chrome ----------------
const TAB_TITLES = { overview: 'Overview', sessions: 'Sessions', prompts: 'Prompts', team: 'Team & devices', local: 'This computer', settings: 'Settings' };
function selectTab(tab) {
  S.tab = tab;
  $('#page-title').textContent = TAB_TITLES[tab] || '';
  $('#page-kicker').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#view-admin').dataset.tab = tab;
  for (const b of $$('#tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  for (const p of $$('.tab-pane')) p.classList.toggle('hidden', p.id !== 'pane-' + tab);
  $('#toolbar').classList.toggle('hidden', !['overview', 'sessions', 'prompts'].includes(tab));
  if (tab === 'prompts') loadPrompts(true);
  if (tab === 'local') renderLocal();
  if (tab === 'settings') renderSettings();
  if (tab === 'team' || tab === 'overview' || tab === 'sessions') renderAll();
  if (tab === 'team') renderRequests();
}
for (const b of $$('#tabs button')) b.onclick = () => selectTab(b.dataset.tab);

function setSeg(sel, attr, val) { for (const b of $$(sel + ' button')) b.classList.toggle('active', b.dataset[attr] === val); }
setSeg('#f-range', 'r', S.range);
setSeg('#f-metric', 'm', S.metric);
$('#custom-range').classList.toggle('hidden', S.range !== 'custom');
for (const b of $$('#f-range button')) b.onclick = () => {
  S.range = b.dataset.r; localSet('range', S.range); setSeg('#f-range', 'r', S.range);
  $('#custom-range').classList.toggle('hidden', S.range !== 'custom');
  if (S.range === 'custom' && !$('#f-from').value) {
    const t = new Date(); const f = new Date(Date.now() - 6 * 864e5);
    $('#f-from').value = isoDay(f); $('#f-to').value = isoDay(t);
  }
  refresh(true);
};
for (const b of $$('#f-metric button')) b.onclick = () => { S.metric = b.dataset.m; localSet('metric', S.metric); setSeg('#f-metric', 'm', S.metric); renderAll(); };
$('#f-account').onchange = () => { S.account = $('#f-account').value; localSet('account', S.account); refresh(true); };
$('#f-from').onchange = $('#f-to').onchange = () => refresh(true);

function isoDay(d) { const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; }
function sod(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

function rangeBounds() {
  const now = new Date(), today = sod(now), tomorrow = addDays(today, 1);
  switch (S.range) {
    case 'yesterday': return { from: addDays(today, -1), to: today, label: 'Yesterday' };
    case '7d': return { from: addDays(today, -6), to: tomorrow, label: 'Last 7 days' };
    case '30d': return { from: addDays(today, -29), to: tomorrow, label: 'Last 30 days' };
    case 'custom': {
      const f = $('#f-from').value ? new Date($('#f-from').value + 'T00:00') : addDays(today, -6);
      const t = $('#f-to').value ? addDays(new Date($('#f-to').value + 'T00:00'), 1) : tomorrow;
      return { from: f, to: t, label: 'Custom range' };
    }
    case 'planweek': {   // the server counts every account from its own reset
      const own = ((S.data && S.data.plan) || []).filter((p) => !S.account || (p.accounts || []).includes(S.account));
      const one = own.length === 1 ? own[0] : null;
      return { from: new Date(Date.now() - 7 * 864e5), to: new Date(Date.now() + 60000), plan: true,
        label: one && one.reset_known ? `Plan week: ${fmtDT(one.week_start)} → ${fmtDT(one.resets_at)}` : 'Plan week: every Claude account counted from its own last reset' };
    }
    default: return { from: today, to: tomorrow, label: 'Today' };
  }
}

// ---------------- data ----------------
async function loadRequests() {
  if (!bridge.requests) return;
  try { S.reqs = await bridge.requests(); } catch { S.reqs = null; }
  const n = S.reqs ? S.reqs.requests.filter((r) => r.status === 'pending').length : 0;
  const tb = $('#tabs button[data-tab="team"]');
  if (tb) {
    let b = tb.querySelector('.badge');
    if (!b) { b = document.createElement('i'); b.className = 'badge'; tb.appendChild(b); }
    b.textContent = n; b.classList.toggle('hidden', !n);
  }
  if (S.tab === 'team') renderRequests();
}
function renderRequests() {
  const el = $('#requests');
  if (!el) return;
  if (!S.reqs) { el.innerHTML = '<p class="muted small">Run the latest supabase/schema.sql to turn on join requests.</p>'; return; }
  const pend = S.reqs.requests.filter((r) => r.status === 'pending');
  const done = S.reqs.requests.filter((r) => r.status !== 'pending').slice(0, 6);
  const ini = (n) => esc(String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
  $('#join-open').checked = S.reqs.join_open !== false;
  el.innerHTML = (pend.length ? pend.map((r) => `<div class="req" data-id="${esc(r.id)}">
      <div class="av">${ini(r.name)}</div>
      <div class="rq-main"><input class="rq-name" value="${esc(r.name)}" title="You can change the name before approving" />
        <div class="muted small">${esc(r.hostname || 'unknown computer')}${r.os_user ? ' · ' + esc(r.os_user) : ''}${r.platform ? ' · ' + esc(/darwin/.test(r.platform) ? 'macOS' : /win32/.test(r.platform) ? 'Windows' : r.platform) : ''} · asked ${esc(fmtAgo(r.created_at))}</div></div>
      <div class="row-actions"><button class="btn primary sm" data-req="approve">Approve</button><button class="btn danger sm" data-req="reject">Reject</button></div>
    </div>`).join('') : '<div class="empty">No requests waiting. Employees open the app, type their name and press “Request access”.</div>') +
    (done.length ? `<div class="req-done">${done.map((r) => `<span class="pill ${r.status === 'approved' ? 'good' : 'bad'}">${esc(r.name)} · ${esc(r.status)} ${esc(fmtAgo(r.decided_at))}</span>`).join('')}</div>` : '');
}
$('#requests') && ($('#requests').onclick = async (e) => {
  const b = e.target.closest('button[data-req]');
  if (!b) return;
  const row = b.closest('.req');
  const approve = b.dataset.req === 'approve';
  const name = row.querySelector('.rq-name').value.trim();
  if (!approve && !(await confirmBox(`Reject the request from <b>${esc(name)}</b>?`, 'Reject', true))) return;
  b.disabled = true;
  try {
    await bridge.decideRequest({ id: row.dataset.id, approve, name });
    toast(approve ? `${name} approved — their laptop connects within a few seconds` : 'Request rejected');
    await loadRequests(); refresh(true);
  } catch (err) { toast(err.message); b.disabled = false; }
});
$('#join-open') && ($('#join-open').onchange = async (e) => { try { await bridge.setJoinOpen(e.target.checked); toast(e.target.checked ? 'Join requests are open' : 'Join requests are closed'); } catch (err) { toast(err.message); } });
$('#btn-team-code') && ($('#btn-team-code').onclick = async () => {
  const code = await bridge.teamCode();
  openModal(`<h2>Team code</h2><p class="muted">Only needed for an app that was not installed from your team installer. Employees paste it once, type their name and send a request — you still approve every laptop. It contains no secret.</p>
    <textarea rows="3" readonly>${esc(code)}</textarea><div class="modal-actions"><button class="btn" id="m-close">Close</button><button class="btn primary" id="m-copy">Copy</button></div>`);
  $('#m-copy').onclick = async () => { await bridge.copy(code); toast('Team code copied'); };
  $('#m-close').onclick = closeModal;
});

async function refresh(force) {
  if (S.inflight || (!force && document.hidden)) return;
  if (!force && !['overview', 'sessions', 'prompts', 'team'].includes(S.tab)) return;
  S.inflight = true;
  const b = rangeBounds();
  try {
    const data = await bridge.overview({
      from: b.from.toISOString(), to: b.to.toISOString(), account: S.account || null, planWeek: !!b.plan,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    S.data = data; S.lastOk = Date.now(); S.lastErr = null;
    loadRequests();
    learnWeekAnchor(data);
    $('#range-label').textContent = rangeBounds().label;
    renderAll();
    if (S.tab === 'prompts') loadPrompts(false);
  } catch (e) {
    S.lastErr = e.message;
    if (/sign-in required|not signed in|refresh token|invalid.*grant/i.test(e.message)) { S.st = await bridge.state(); route(); }
  } finally { S.inflight = false; updateLive(); }
}

function learnWeekAnchor(d) {
  let best = null;
  // the server knows each account's own weekly window
  const known = (d.plan || []).filter((p) => p.reset_known && p.resets_at);
  if (known.length) {
    const pick = (S.account && known.find((p) => (p.accounts || []).includes(S.account))) ||
      known.slice().sort((a, b) => Number(b.weight_total) - Number(a.weight_total))[0];
    best = Date.parse(pick.resets_at);
  }
  if (!best) for (const l of d.limits || []) {
    const r = l.buckets && l.buckets.seven_day && l.buckets.seven_day.resets_at;
    if (r && !isNaN(Date.parse(r))) best = Math.max(best || 0, Date.parse(r));
  }
  if (!known.length) for (const h of d.limit_hits || []) {
    if (h.limit_type === 'seven_day' && h.resets_at) best = Math.max(best || 0, Date.parse(h.resets_at));
  }
  if (best && best !== S.weekAnchor) {
    const had = S.weekAnchor;
    S.weekAnchor = best; localSet('weekAnchor', String(best));
    if (S.range === 'planweek' && !had) setTimeout(() => refresh(true), 50);
  }
}

function updateLive() {
  const el = $('#live');
  if (!el) return;
  el.classList.toggle('ok', !!S.lastOk && !S.lastErr);
  el.classList.toggle('bad', !!S.lastErr);
  $('#live-text').textContent = S.lastErr ? 'Offline — ' + S.lastErr.slice(0, 60) : S.lastOk ? 'Live · updated ' + fmtAgo(S.lastOk) : 'Connecting…';
}

// ---------------- derived ----------------
function deviceMap() {
  const m = {};
  const devs = (S.data && S.data.devices) || [];
  devs.forEach((d, i) => { m[d.id] = { ...d, color: COLORS[i % COLORS.length] }; });
  return m;
}
function accountMap() {
  const m = {};
  for (const a of (S.data && S.data.accounts) || []) m[a.account_uuid] = a;
  return m;
}
function devName(dm, id) { return (dm[id] && dm[id].name) || 'Unknown laptop'; }

function renderAll() {
  renderCal();
  if (!S.data) return;
  S.pm = planModel();
  const rates = S.pm.filter((x) => x.rate != null).sort((a, b) => b.wTot - a.wTot);
  S.limitRate = rates.length ? Math.max(...rates.filter((x) => x.tier === rates[0].tier).map((x) => x.rate)) : null;
  S.metricTotal = Number((S.data.totals || {}).cost) || 0;
  renderAccountsFilter();
  if (S.tab === 'overview') renderOverview();
  if (S.tab === 'sessions') renderSessions();
  if (S.tab === 'team') renderTeam();
}

function renderAccountsFilter() {
  const sel = $('#f-account');
  const accs = S.data.accounts || [];
  const want = ['<option value="">All accounts</option>'].concat(accs.map((a) =>
    `<option value="${esc(a.account_uuid)}">${esc(a.email || a.display_name || a.account_uuid.slice(0, 8))}${a.plan_tier ? ' · ' + esc(a.plan_tier.replace(/^default_claude_/, '').replace(/_/g, ' ')) : ''}</option>`)).join('');
  if (sel.dataset.sig !== want) { sel.innerHTML = want; sel.dataset.sig = want; }
  sel.value = S.account;
}

// what the person typed, without the notes Claude's apps add around it
function typed(x) { return x ? cleanPrompt(x) || '(no text typed)' : x; }
function brief(x) { const t = x.replace(/\s+/g, ' '); return t.length > 180 ? t.slice(0, 180).trimEnd() + '…' : t; }

// ---------------- overview ----------------
const BUCKET_NAMES = {
  five_hour: 'Current 5-hour session', seven_day: 'Weekly · all models', seven_day_opus: 'Weekly · Opus',
  seven_day_sonnet: 'Weekly · Sonnet', seven_day_fable: 'Weekly · Fable', seven_day_oauth_apps: 'Weekly · apps',
};
function bucketName(k) { return BUCKET_NAMES[k] || k.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()); }

// Anthropic also sends limits under internal names. They are saved, but get no card:
// nobody can tell what they are, and they look like a second account.
const knownLimit = (k) => k in BUCKET_NAMES || /^(five_hour|seven_day)/.test(k);

function latestLimits() {
  // per org+bucket keep the freshest reading across sources
  const best = {};
  for (const l of S.data.limits || []) {
    for (const [k, v] of Object.entries(l.buckets || {})) {
      if (!knownLimit(k)) continue;
      const key = l.org_uuid + '|' + k;
      const t = Date.parse(l.captured_at);
      if (!best[key] || t > best[key].t) best[key] = { org: l.org_uuid, k, pct: Number(v.pct) || 0, resets_at: v.resets_at, t, source: l.source, email: l.email };
    }
  }
  return Object.values(best).sort((a, b) => (a.org + a.k).localeCompare(b.org + b.k));
}

// Weekly limit per Claude account.
//
// Every account has its own weekly %. To say how much of it each person used we
// need "how many % of the limit one unit of usage costs" (the rate). An account's
// own reading gives pct ÷ tracked usage, but that is too HIGH when people use the
// account on laptops without the tracker (or in the Chat tab / claude.ai / phone),
// because their usage is in the % but not in our numbers. So the rate of the
// account with the LEAST hidden usage — the lowest rate on the same plan — is used
// for everyone; whatever is left of an account's % is shown as "not tracked".
function planModel() {
  const plan = (S.data && S.data.plan) || [];
  if (plan.length && plan[0].by_device && 'untracked' in plan[0]) return plan.map((p) => {   // worked out by the database (1.7+)
    const cloud = {};
    for (const c of p.cloud || []) {
      const x = (cloud[c.device_id] = cloud[c.device_id] || { pct: 0, secs: 0, web: 0, n: 0 });
      x.pct += Number(c.pct) || 0; if (c.kind === 'web') x.web += Number(c.secs) || 0; else { x.secs += Number(c.secs) || 0; x.n += 1; }
    }
    const devs = (p.by_device || []).map((d) => ({ ...d, local: Number(d.of_limit) || 0, cl: cloud[d.device_id] }));
    for (const id of Object.keys(cloud)) if (!devs.some((d) => d.device_id === id) && cloud[id].pct >= 0.05) devs.push({ device_id: id, cost: 0, fable_cost: 0, requests: 0, tokens: 0, last_ts: null, local: 0, cl: cloud[id] });
    for (const d of devs) d.ofLimit = d.local + (d.cl ? d.cl.pct : 0);
    const now = p.now == null ? null : Number(p.now);
    return { ...p, cap: p.captured_at ? Date.parse(p.captured_at) : null, inWeek: !!p.in_week, wTot: Number(p.weight_total) || 0, rate: p.rate == null ? null : Number(p.rate),
      now, est: now != null && !p.fresh && (!p.in_week || Math.abs(now - Number(p.pct)) > 0.05), devs, untracked: Number(p.untracked) || 0, server: true };
  });
  const am = accountMap();
  const tierOf = (p) => { for (const a of p.accounts || []) if (am[a] && am[a].plan_tier) return am[a].plan_tier; return ''; };
  const rows = plan.map((p) => {
    const cap = p.captured_at ? Date.parse(p.captured_at) : null;
    const ws = Date.parse(p.week_start);
    const inWeek = cap != null && p.pct != null && cap >= ws;
    const wTot = Number(p.weight_total) || 0;
    const wBefore = inWeek ? Number(p.weight_before_reading) || 0 : 0;
    const base = inWeek ? Number(p.pct) : 0;
    const own = inWeek && base >= 3 && wBefore >= 10 ? base / wBefore : null;
    return { ...p, cap, ws, inWeek, wTot, wBefore, base, own, tier: tierOf(p) };
  });
  const minOf = (xs) => (xs.length ? Math.min(...xs) : null);
  for (const r of rows) {
    const sameTier = rows.filter((x) => x.own != null && x.tier === r.tier).map((x) => x.own);
    const rate = minOf(sameTier) ?? minOf(rows.filter((x) => x.own != null).map((x) => x.own));
    const rateSrc = rate == null ? null : r.own === rate ? 'own' : 'other';
    const after = Math.max(0, r.wTot - r.wBefore);
    const fresh = r.inWeek && Date.now() - r.cap < 3 * 60 * 1000;
    let now = null, est = false;
    if (fresh) now = Number(r.pct);
    else if (r.inWeek) { now = Math.min(100, r.base + (rate != null ? rate * after : 0)); est = rate != null && after > 0.005; }
    else if (rate != null) { now = Math.min(100, rate * r.wTot); est = true; }
    let devs = (r.by_device || []).map((d) => ({ ...d, share: r.wTot ? Number(d.cost) / r.wTot : 0, ofLimit: rate != null ? rate * Number(d.cost) : null }));
    if (rate == null && now != null) devs = devs.map((d) => ({ ...d, ofLimit: now * d.share }));   // no calibration yet
    const tracked = devs.reduce((a, d) => a + (d.ofLimit || 0), 0);
    if (now != null && tracked > now && tracked > 0) devs = devs.map((d) => ({ ...d, ofLimit: (d.ofLimit * now) / tracked }));
    const trackedPct = devs.reduce((a, d) => a + (d.ofLimit || 0), 0);
    const untracked = now != null ? Math.max(0, now - trackedPct) : null;
    Object.assign(r, { rate, rateSrc, now, est, fresh, devs, trackedPct, untracked, canSplit: rate != null && rateSrc === 'other' });
  }
  return rows;
}
function planFor(pm, org) { return pm.find((p) => p.org_uuid === org); }
function accountLabel(am, uuids) {
  for (const u of uuids || []) if (am[u] && (am[u].email || am[u].display_name)) return am[u].email || am[u].display_name;
  return (uuids && uuids[0] ? 'Account ' + String(uuids[0]).slice(0, 8) : 'Unknown account');
}
const tierLabel = (t) => (t ? String(t).replace(/^default_claude_/, '').replace(/_/g, ' ') : '');

// per-day totals for the tile sparklines
function dailyTotals() {
  const b = rangeBounds(), out = {};
  for (let x = sod(b.from); x < b.to && Object.keys(out).length < 120; x = addDays(x, 1)) out[isoDay(x)] = { cost: 0, tokens: 0, requests: 0, n: 0 };
  for (const r of S.data.daily || []) {
    const k = String(r.d).slice(0, 10);
    if (!out[k]) continue;
    out[k].cost += Number(r.cost) || 0; out[k].tokens += Number(r.tokens) || 0;
  }
  for (const s2 of S.data.sessions || []) {
    const k = s2.last_ts ? isoDay(new Date(s2.last_ts)) : null;
    if (k && out[k]) { out[k].n += 1; out[k].requests += Number(s2.n) || 0; }
  }
  return Object.values(out);
}
function sparkPath(vals, w, h, pad) {
  const max = Math.max(1e-9, ...vals), n = Math.max(1, vals.length - 1);
  return vals.map((v, i) => [pad + ((w - 2 * pad) * i) / n, h - pad - ((h - 2 * pad) * v) / max]);
}
function smooth(pts) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
    d += ` C${cx.toFixed(1)},${y0.toFixed(1)} ${cx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}
function sparkArea(vals) {
  if (vals.length < 2) vals = [0, ...vals, 0];
  const pts = sparkPath(vals, 160, 46, 3), line = smooth(pts);
  return `<svg viewBox="0 0 160 46" preserveAspectRatio="none"><path class="fillp" d="${line} L157,46 L3,46 Z"/><path class="linep" d="${line}"/></svg>`;
}
function sparkWave(vals) {
  if (vals.length < 2) vals = [0, ...vals, 0];
  return `<svg viewBox="0 0 160 46" preserveAspectRatio="none"><path class="linep thick" d="${smooth(sparkPath(vals, 160, 46, 6))}"/></svg>`;
}
function sparkBars(vals, thin) {
  const max = Math.max(1e-9, ...vals), n = Math.max(1, vals.length), w = 160 / n;
  return `<svg viewBox="0 0 160 46" preserveAspectRatio="none">${vals.map((v, i) => { const h = Math.max(2, (40 * v) / max); return `<rect x="${(i * w + w * (thin ? 0.3 : 0.15)).toFixed(1)}" y="${(46 - h).toFixed(1)}" width="${(w * (thin ? 0.4 : 0.7)).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"/>`; }).join('')}</svg>`;
}
function miniRing(pct) {
  const C = 2 * Math.PI * 17, v = Math.max(0, Math.min(100, pct || 0));
  return `<svg viewBox="0 0 46 46" class="ring"><circle cx="23" cy="23" r="17" class="rt"/><circle cx="23" cy="23" r="17" class="rv" stroke-dasharray="${((C * v) / 100).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 23 23)"/></svg>`;
}

// sidebar calendar: pick a whole month in one click
function renderCal() {
  const el = $('#cal');
  if (!el) return;
  const now = new Date();
  if (!S.calYear) S.calYear = now.getFullYear();
  const f = $('#f-from').value, t = $('#f-to').value;
  const years = [now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear()];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  el.innerHTML = `<div class="cal-y">${years.map((y) => `<button data-y="${y}" class="${y === S.calYear ? 'on' : ''}">${y}</button>`).join('')}</div>
    <div class="cal-m">${months.map((m, i) => {
      const first = isoDay(new Date(S.calYear, i, 1)), last = isoDay(new Date(S.calYear, i + 1, 0));
      const on = S.range === 'custom' && f === first && t === last;
      const future = new Date(S.calYear, i, 1) > now;
      return `<button data-m="${i}" class="${on ? 'on' : ''}" ${future ? 'disabled' : ''}>${m}</button>`;
    }).join('')}</div>`;
}
document.addEventListener('click', (e) => {
  const y = e.target.closest('#cal [data-y]');
  if (y) { S.calYear = Number(y.dataset.y); renderCal(); return; }
  const m = e.target.closest('#cal [data-m]');
  if (!m || m.disabled) return;
  const i = Number(m.dataset.m);
  $('#f-from').value = isoDay(new Date(S.calYear, i, 1));
  $('#f-to').value = isoDay(new Date(S.calYear, i + 1, 0));
  S.range = 'custom'; localSet('range', 'custom'); setSeg('#f-range', 'r', 'custom');
  $('#custom-range').classList.remove('hidden');
  if (S.tab !== 'overview' && S.tab !== 'sessions') selectTab('overview');
  renderCal(); refresh(true);
});

// gentle 3D tilt that follows the mouse on tiles and cards
(function tilt() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let cur = null;
  const SEL = '.kpi, .limit, .plan-card';
  document.addEventListener('mousemove', (e) => {
    const el = e.target.closest(SEL);
    if (cur && cur !== el) { cur.style.transform = ''; cur = null; }
    if (!el) return;
    cur = el;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
    const max = el.classList.contains('plan-card') ? 1.5 : 7;
    el.style.transform = `perspective(900px) rotateX(${(-py * max).toFixed(2)}deg) rotateY(${(px * max).toFixed(2)}deg) translateY(-3px)`;
  });
  document.addEventListener('mouseleave', () => { if (cur) { cur.style.transform = ''; cur = null; } }, true);
})();

// instrument-style dial: 270° arc with tick marks
function gaugeSvg(pct, cls) {
  const R = 44, C = 2 * Math.PI * R, L = C * 0.75, v = Math.max(0, Math.min(100, Number(pct) || 0));
  let ticks = '';
  for (let i = 0; i <= 20; i++) {
    const a = ((135 + 13.5 * i) * Math.PI) / 180, r1 = 58, r2 = i % 5 === 0 ? 51 : 54;
    ticks += `<line class="${i % 5 === 0 ? 'major' : ''}" x1="${(60 + r1 * Math.cos(a)).toFixed(2)}" y1="${(60 + r1 * Math.sin(a)).toFixed(2)}" x2="${(60 + r2 * Math.cos(a)).toFixed(2)}" y2="${(60 + r2 * Math.sin(a)).toFixed(2)}"/>`;
  }
  const na = ((135 + 2.7 * v) * Math.PI) / 180;
  return `<svg class="gauge ${cls}" viewBox="0 0 120 120" aria-hidden="true">
    <g transform="rotate(135 60 60)"><circle class="g-track" cx="60" cy="60" r="${R}" stroke-dasharray="${L.toFixed(2)} ${C.toFixed(2)}"/>
    <circle class="g-val" cx="60" cy="60" r="${R}" stroke-dasharray="${((L * v) / 100).toFixed(2)} ${C.toFixed(2)}"/></g>
    <g class="ticks">${ticks}</g>
    ${cls === 'idle' ? '' : `<circle class="g-tip" cx="${(60 + R * Math.cos(na)).toFixed(2)}" cy="${(60 + R * Math.sin(na)).toFixed(2)}" r="5.5"/>`}
  </svg>`;
}

function renderOverview() {
  const d = S.data, dm = deviceMap(), am = accountMap();
  const pm = S.pm || planModel();
  // limits
  const lim = latestLimits();
  const orgs = new Set(lim.map((l) => l.org));
  const orgLabel = (org) => { const a = Object.values(am).find((x) => x.org_uuid === org); return a ? (a.email || a.org_name || '') : ''; };
  const dial = (pct, cls, big, unit) => `<div class="dial">${gaugeSvg(pct, cls)}<div class="dial-c"><div class="dv">${big}${unit ? '<small>' + unit + '</small>' : ''}</div></div></div>`;
  $('#db-old').classList.toggle('hidden', !d.old_database);
  $('#limits').innerHTML = lim.length ? lim.map((l) => {
    const p = l.k === 'seven_day' ? planFor(pm, l.org) : null;
    const useEst = p && p.now != null && (p.est || !p.inWeek);
    const who = orgs.size > 1 ? `<div class="acct">${esc(orgLabel(l.org))}</div>` : '';
    if (p && !p.inWeek && p.now == null) {   // the reading is from before the last weekly reset
      return `<div class="limit">${dial(0, 'idle', '?', '')}
        <div class="meta"><div class="t">${esc(bucketName(l.k))}</div>${who}
        <div class="state">reset since last reading</div>
        <div class="f">${esc(fmtIn(p.resets_at))} · last reading was ${esc(fmtPct(l.pct))}, <b>${esc(fmtAgo(l.t))}</b>, before the weekly reset. Open Claude desktop → Settings → Usage once, or sign in to Claude Code in a terminal, to get a new reading.</div></div>
      </div>`;
    }
    const pct = useEst ? p.now : l.pct;
    const cls = pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : 'good';
    const stale = Date.now() - l.t > 30 * 60 * 1000;
    const resets = l.resets_at || (p && p.reset_known ? p.resets_at : null);
    const src = l.source === 'oauth' ? 'live reading' : 'from Claude desktop';
    const foot = useEst
      ? `estimate: last reading ${p.inWeek ? fmtPct(l.pct) : 'was before the weekly reset'} (${src}, <b>${esc(fmtAgo(l.t))}</b>) + usage since`
      : `${src} · ${stale ? '<b>as of ' + esc(fmtAgo(l.t)) + '</b>' : 'as of ' + esc(fmtAgo(l.t))}`;
    return `<div class="limit">${dial(pct, cls, (useEst ? '≈' : '') + fmtPct(pct).replace('%', ''), '%')}
      <div class="meta"><div class="t">${esc(bucketName(l.k))}</div>${who}
      <div class="state">${useEst ? 'used now · estimate' : 'used'}${resets ? ' · <b>' + esc(fmtIn(resets)) + '</b>' : ''}</div>
      <div class="f">${foot}</div></div>
    </div>`;
  }).join('') : `<div class="limit">${dial(0, 'idle', '—', '')}<div class="meta"><div class="t">Plan limits</div>
      <div class="f">No reading yet. Open Claude desktop → Settings → Usage on any tracked laptop, or sign in once with <span class="mono">claude</span> in a terminal for live readings.</div></div></div>`;

  renderPlanSplit(dm, am, pm);

  // KPIs
  const t = d.totals || {};
  const fableCost = (d.by_model || []).filter((m) => isFable(m.model)).reduce((a, m) => a + metricOf(m), 0);
  const all = metricOf(t);
  const devs = d.devices || [];
  const online = devs.filter((x) => x.online && !x.revoked_at).length;
  const sessionsCount = (d.sessions || []).length;
  const promptsCount = Object.values(d.prompt_counts || {}).reduce((a, n) => a + Number(n), 0);
  const daySeries = dailyTotals();
  const fablePct = all ? (fableCost / all) * 100 : 0;
  const activeDevs = devs.filter((x) => !x.revoked_at);
  const tiles = [
    { l: 'Limit used', v: S.limitRate != null ? '≈ ' + fmtLimit(t.cost) : '—', s: S.limitRate != null ? 'of one weekly limit · tracked laptops' : 'needs a limit reading', deco: sparkArea(daySeries.map((x) => x.cost)) },
    { l: 'Prompts', v: promptsCount.toLocaleString(), s: `${Number(t.requests || 0).toLocaleString()} model responses`, deco: sparkBars(daySeries.map((x) => x.requests)) },
    { l: 'Fable share', v: fmtPct(fablePct), s: S.metric === 'cost' ? 'of limit used' : 'of tokens', deco: miniRing(fablePct) },
    { l: 'Total tokens', v: fmtTok(t.tokens), s: `${fmtTok(t.cache_read)} cache reads`, deco: sparkWave(daySeries.map((x) => x.tokens)) },
    { l: 'Sessions', v: sessionsCount >= 300 ? '300+' : String(sessionsCount), s: 'active in range', deco: sparkBars(daySeries.map((x) => x.n), true) },
    { l: 'Laptops online', v: `${online}/${activeDevs.length}`, s: 'reporting now', deco: `<div class="dots">${activeDevs.map((x) => `<i class="${x.online ? 'on' : ''}"></i>`).join('')}</div>` },
  ];
  $('#kpis').innerHTML = tiles.map((x, i) => `<div class="kpi t${i + 1}"><div class="l">${esc(x.l)}</div><div class="v">${esc(x.v)}</div><div class="s">${esc(x.s)}</div><div class="deco">${x.deco}</div></div>`).join('');

  renderLeaderboard(dm, am, pm);
  renderCharts(dm);
  renderHours(dm);
  renderHits(dm);
}

// "Of the X% used this week, who used how much" — one card per Claude account.
function ringSvg(parts, now) {
  // parts: [{ v: % of the limit, color, cls }]; the rest of 100% is the empty track
  const R = 62, C = 2 * Math.PI * R;
  let off = 0, arcs = '';
  for (const p of parts) {
    if (!(p.v > 0)) continue;
    const len = Math.min(C - off, (C * p.v) / 100);
    if (len <= 0) break;
    arcs += `<circle class="seg ${p.cls || ''}" cx="80" cy="80" r="${R}" stroke="${p.color}" stroke-dasharray="${Math.max(0, len - 1.5).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 80 80)"/>`;
    off += len;
  }
  return `<svg class="pring" viewBox="0 0 160 160" aria-hidden="true">
    <circle class="track" cx="80" cy="80" r="${R}"/>${arcs}
    <circle class="hole" cx="80" cy="80" r="48"/>
  </svg>`;
}

function renderPlanSplit(dm, am, pm) {
  const el = $('#plan-split');
  const list = pm.filter((p) => p.pct != null || p.wTot > 0).sort((a, b) => (b.now || 0) - (a.now || 0));
  if (!list.length) { el.innerHTML = ''; return; }
  const noDevices = !(S.data.devices || []).some((x) => !x.revoked_at);
  el.innerHTML = (noDevices ? '<div class="notice bad">No laptops are connected (Team &amp; devices is empty), so there is no usage to split. The limit % below are the last readings saved for each Claude account.</div>' : '') +
    '<div class="plan-grid">' + list.map((p, ci) => {
      const label = accountLabel(am, p.accounts);
      const src = p.source === 'oauth' ? 'live reading' : 'Claude desktop';
      const reading = p.pct == null ? 'No limit reading yet'
        : p.inWeek ? `Last reading ${fmtPct(Number(p.pct))} · ${fmtAgo(p.captured_at)} · ${src}${p.est ? ' + usage since' : ''}`
          : `Last reading was before this week's reset (${fmtAgo(p.captured_at)})`;
      const devs = p.devs.slice().sort((a, b) => b.ofLimit - a.ofLimit || b.cost - a.cost);
      const onAcct = (S.data.devices || []).filter((x) => !x.revoked_at && (p.accounts || []).includes(x.account_uuid));
      const now = p.now;
      const parts = devs.map((x) => ({ v: x.ofLimit, color: (dm[x.device_id] || {}).color || '#999' }))
        .concat(p.untracked > 0.05 ? [{ v: p.untracked, color: 'var(--untracked)', cls: 'untracked' }] : []);
      const row = (dot, name, sub, pctOf, part, color, cls) => `
        <div class="prow ${cls || ''}">
          <div class="pwho"><span class="sw" style="background:${color}"></span><div><b>${name}</b><div class="muted small">${sub}</div></div></div>
          <div class="pbar"><div class="bar b3d"><i style="width:${Math.min(100, part).toFixed(1)}%;background-color:${color}"></i></div><span>${esc(fmtPct(part))}</span></div>
          <div class="pval"><b>${pctOf}</b><span class="muted small">of ${now == null ? '?' : esc(fmtPct(now))}</span></div>
        </div>`;
      const rows = devs.map((x) => {
        const dv = dm[x.device_id] || {};
        const part = now ? (x.ofLimit / now) * 100 : 0;
        const fab = Number(x.cost) ? fmtPct((Number(x.fable_cost) / Number(x.cost)) * 100) : '—';
        const c = x.cl && x.cl.pct >= 0.05 ? x.cl : null;
        const how = c ? [c.secs >= 60 ? fmtDur(c.secs * 1000) + ' in cloud sessions' : '', c.web >= 60 ? fmtDur(c.web * 1000) + ' on claude.ai' : ''].filter(Boolean).join(', ') : '';
        return row(true, esc(devName(dm, x.device_id)) + (c ? ` <span class="pill cloud" title="Estimated: the account's % rose while this person had it open (${esc(how)}) and more than the tracked work explains">cloud ≈ ${esc(fmtPct(c.pct))}</span>` : ''),
          (x.requests ? `Fable ${esc(fab)} · ${Number(x.requests).toLocaleString()} responses · ${esc(fmtAgo(x.last_ts))}` : 'no local work') + (how ? ` · ${esc(how)}` : ''),
          x.ofLimit == null ? '—' : '≈ ' + esc(fmtPct(x.ofLimit)), part, dv.color || '#999');
      }).join('') + (p.untracked > 0.05 && now ? row(false, 'Not tracked', p.server ? 'nobody had a cloud session open then: phone, another computer, or the Chat tab' : 'laptops without the tracker · Chat tab · claude.ai · phone',
        '≈ ' + esc(fmtPct(p.untracked)), (p.untracked / now) * 100, 'var(--untracked)', 'untracked-row') : '');
      const hint = !devs.length
        ? `No connected laptop has used this account since its weekly reset. Install the tracker on the laptops that use ${esc(label)} to see who used it.`
        : p.rate == null ? 'Not enough data yet to separate untracked use, so the whole % is split over the tracked laptops.'
          : p.untracked > 0.05 ? (p.server ? `The “not tracked” part was used on ${esc(label)} while no tracked laptop showed a cloud session: a phone, a private computer, the Chat tab, or a laptop with an older tracker.` : `Install the tracker on every laptop that uses ${esc(label)} to see who the “not tracked” part is.`) : '';
      return `<div class="card plan-card">
        <div class="plan-head h${(ci % 3) + 1}">
          <div><div class="ph-k">Weekly limit</div><div class="ph-t">${esc(label)}</div></div>
          <div class="ph-r">${p.tier ? '<span class="chip">' + esc(tierLabel(p.tier)) + '</span>' : ''}<span>${p.reset_known ? esc(fmtIn(p.resets_at)) : 'reset time unknown'}</span></div>
        </div>
        <div class="plan-body">
          <div class="plan-ring">
            <div class="ring-wrap">${ringSvg(parts, now)}
              <div class="ring-c"><div class="rv">${now == null ? '?' : (p.est ? '≈' : '') + esc(fmtPct(now).replace('%', ''))}<small>%</small></div><div class="rl">${p.est ? 'used · estimate' : 'used'}</div></div>
            </div>
            <div class="ring-meta">
              <div><span>Reading</span><b>${esc(reading)}</b></div>
              <div><span>Laptops</span><b>${onAcct.length} tracked on this account</b></div>
              <div><span>Week</span><b>${p.reset_known ? 'since ' + esc(fmtDT(p.week_start)) : 'last 7 days'}</b></div>
            </div>
          </div>
          <div class="plan-people">
            <div class="stack b3d">${parts.map((x) => x.v > 0 ? `<i class="${x.cls || ''}" style="width:${Math.min(100, x.v).toFixed(2)}%;background-color:${x.color}"></i>` : '').join('')}</div>
            <div class="ruler">${[0, 25, 50, 75, 100].map((x) => `<span style="left:${x}%">${x}${x === 100 ? '%' : ''}</span>`).join('')}</div>
            <div class="prow phead"><div>Employee</div><div>Part of what is used</div><div>Of the weekly limit</div></div>
            ${rows || '<div class="empty">Nobody tracked used this account since the weekly reset.</div>'}
            ${hint ? `<div class="phint">${hint}</div>` : ''}
          </div>
        </div>
      </div>`;
    }).join('') + '</div>' +
    `<p class="muted small plan-note">How this is worked out: every model response is weighted by how heavy its model is (Fable counts about twice Opus). How many % that weight costs is learned from the last 3 weeks of all accounts on the same plan. When an account's % rises by more than the tracked work explains, the difference goes to whoever had a <b>cloud session</b> open at that time (marked “cloud ≈”, an estimate). The rest stays “not tracked”.</p>`;
}

function renderLeaderboard(dm, am, pm) {
  const d = S.data;
  const src = d.by_device_account || (d.by_device || []).map((r) => ({ ...r, account_uuid: null }));
  const groups = {};
  const seen = new Set();
  for (const r of src) { const k = r.account_uuid || ''; (groups[k] = groups[k] || []).push({ ...r }); seen.add(r.device_id); }
  for (const dv of d.devices || []) {   // idle laptops show up with 0
    if (seen.has(dv.id) || dv.revoked_at) continue;
    const k = S.account || (groups[dv.account_uuid || ''] ? dv.account_uuid || '' : Object.keys(groups)[0] || '');
    (groups[k] = groups[k] || []).push({ device_id: dv.id, account_uuid: k || null, cost: 0, tokens: 0, output: 0, requests: 0, last_ts: null });
  }
  const perDevModel = {};
  for (const r of d.by_device_model || []) {
    const k = r.device_id + '|' + (r.account_uuid || '');
    (perDevModel[k] = perDevModel[k] || []).push(r);
  }
  const keys = Object.keys(groups).sort((a, b) => groups[b].reduce((s, r) => s + metricOf(r), 0) - groups[a].reduce((s, r) => s + metricOf(r), 0));
  const grouped = keys.length > 1;
  $('#lb-note').textContent = grouped
    ? 'Each Claude account has its own limit, so the share is counted per account (100% = everything used on that account in this period).'
    : 'Share is based on ' + (S.metric === 'cost' ? 'limit used (each model weighted by how heavy it is)' : 'raw tokens');
  const sc = d.session_counts || {};
  const head = `<thead><tr><th>#</th><th>Employee</th><th>Share${grouped ? ' of account' : ''}</th><th class="num" title="≈ % of one weekly limit">${S.metric === 'cost' ? 'Limit used' : 'Tokens'}</th>
    <th class="num">${S.metric === 'cost' ? 'Tokens' : 'Limit used'}</th><th class="num" title="Estimated use in cloud sessions since the account's weekly reset">Cloud this week</th><th class="num">Output</th><th class="num">Fable share</th><th>Top models</th>
    <th class="num">Sessions</th><th>Last active</th><th>Account now</th></tr></thead><tbody>`;
  let body = '';
  for (const k of keys) {
    const pk = am[k] ? pm.find((x) => x.org_uuid === am[k].org_uuid) : null, rate = pk && pk.rate;
    const lim = (w) => fmtLimit(w, rate), fm = (n) => (S.metric === 'cost' ? lim(n) : fmtTok(n));
    const list = groups[k].sort((a, b) => metricOf(b) - metricOf(a));
    const total = list.reduce((a, r) => a + metricOf(r), 0);
    if (grouped) {
      const acc = am[k];
      const p = acc ? pm.find((x) => x.org_uuid === acc.org_uuid) : null;
      body += `<tr class="grp"><td colspan="12"><b>${esc(k ? accountLabel(am, [k]) : 'Unknown / no account')}</b>${acc && acc.plan_tier ? ' <span class="pill">' + esc(tierLabel(acc.plan_tier)) + '</span>' : ''}
        <span class="muted small"> · ${esc(fm(total))} in this period${p && p.now != null ? ' · weekly limit ' + (p.est ? '≈ ' : '') + esc(fmtPct(p.now)) + ' used' : ''}</span></td></tr>`;
    }
    body += list.map((r, i) => {
      const dv = dm[r.device_id] || {};
      const share = total ? (metricOf(r) / total) * 100 : 0;
      const models = (perDevModel[r.device_id + '|' + (r.account_uuid || '')] || (grouped ? [] : (d.by_device_model || []).filter((m) => m.device_id === r.device_id)))
        .reduce((acc2, m) => { const x = acc2.find((y) => y.model === m.model); if (x) { x.cost += Number(m.cost); x.tokens += Number(m.tokens); } else acc2.push({ model: m.model, cost: Number(m.cost), tokens: Number(m.tokens) }); return acc2; }, [])
        .sort((a, b) => metricOf(b) - metricOf(a));
      const mine = models.reduce((a, m) => a + metricOf(m), 0);
      const fab = models.filter((m) => isFable(m.model)).reduce((a, m) => a + metricOf(m), 0);
      const acc = am[dv.account_uuid];
      const st = dv.revoked_at ? 'rev' : dv.online ? 'on' : 'off';
      return `<tr><td class="muted">${i + 1}</td>
        <td><div class="who"><span class="sw" style="background:${dv.color || '#999'}"></span><span class="st ${st}" title="${st === 'on' ? 'online' : st === 'rev' ? 'revoked' : 'offline — last seen ' + esc(fmtAgo(dv.last_seen_at))}"></span>${esc(devName(dm, r.device_id))}</div></td>
        <td><div class="share"><div class="bar"><i style="width:${share.toFixed(1)}%"></i></div><b>${fmtPct(share)}</b></div></td>
        <td class="num"><b>${esc(fm(metricOf(r)))}</b></td>
        <td class="num">${esc(S.metric === 'cost' ? fmtTok(r.tokens) : lim(r.cost))}</td>
        <td class="num">${((c) => (c && c.pct >= 0.05 ? '≈ ' + esc(fmtPct(c.pct)) : '<span class="muted">—</span>'))(((pk && pk.devs || []).find((x) => x.device_id === r.device_id) || {}).cl)}</td>
        <td class="num">${esc(fmtTok(r.output))}</td>
        <td class="num">${mine ? esc(fmtPct((fab / mine) * 100)) : '—'}</td>
        <td>${models.slice(0, 3).map((m) => pill(m.model)).join('') || '<span class="muted">—</span>'}</td>
        <td class="num">${sc[r.device_id] || 0}</td>
        <td>${esc(r.last_ts ? fmtAgo(r.last_ts) : '—')}</td>
        <td class="small">${esc(acc ? acc.email || acc.display_name || '' : '')}</td></tr>`;
    }).join('');
  }
  $('#leaderboard').innerHTML = head + (body || '<tr><td colspan="12" class="empty">No laptops yet — add employees in “Team &amp; devices”.</td></tr>') + '</tbody>';
}

// person × hour-of-day heat map, office hours unshaded
function renderHours(dm) {
  const rows = {};
  for (const r of S.data.by_hour || []) (rows[r.device_id] = rows[r.device_id] || new Array(24).fill(0))[Number(r.h)] += metricOf(r);
  const ids = Object.keys(rows).sort((a, b) => rows[b].reduce((s, x) => s + x, 0) - rows[a].reduce((s, x) => s + x, 0));
  const max = Math.max(1e-9, ...ids.flatMap((id) => rows[id]));
  $('#hours-note').textContent = `Your local time. Shaded columns = outside office hours (${hourLabel(S.work.start)}–${hourLabel(S.work.end)}, change in Settings).`;
  const hrs = [...Array(24).keys()];
  $('#hours').innerHTML = `<thead><tr><th>Employee</th>${hrs.map((h) => `<th class="h ${isOffHour(h) ? 'off' : ''}">${h % 3 === 0 ? hourLabel(h) : ''}</th>`).join('')}<th class="num">Off-hours</th></tr></thead><tbody>` +
    (ids.length ? ids.map((id) => {
      const v = rows[id], tot = v.reduce((s, x) => s + x, 0), off = hrs.filter(isOffHour).reduce((s, h) => s + v[h], 0);
      return `<tr><td><div class="who"><span class="sw" style="background:${(dm[id] || {}).color || '#999'}"></span>${esc(devName(dm, id))}</div></td>` +
        hrs.map((h) => `<td class="h ${isOffHour(h) ? 'off' : ''}" title="${esc(devName(dm, id))} · ${hourLabel(h)}–${hourLabel((h + 1) % 24)}: ${esc(fmtMetric(v[h]))}"><i style="opacity:${v[h] ? (0.15 + 0.85 * Math.sqrt(v[h] / max)).toFixed(2) : 0}"></i></td>`).join('') +
        `<td class="num">${tot ? (off / tot >= 0.2 ? '<b class="badtext">' + esc(fmtPct((off / tot) * 100)) + '</b>' : esc(fmtPct((off / tot) * 100))) : '—'}</td></tr>`;
    }).join('') : '<tr><td colspan="26" class="empty">No usage in this range.</td></tr>') + '</tbody>';
}

function drawChart(id, cfg) {
  const old = S.charts[id];
  if (old && old.config.type === cfg.type) {
    old.data = cfg.data; old.options = cfg.options; old.update('none');
    return;
  }
  if (old) old.destroy();
  S.charts[id] = new Chart(document.getElementById(id), cfg);
}

let depthRegistered = false;
// gives every chart some depth: drop shadows under datasets and a cylinder shine on bars
const depthPlugin = {
  id: 'depth3d',
  beforeDatasetDraw(chart, args) {
    const { ctx } = chart; ctx.save();
    const type = args.meta.type;
    ctx.shadowColor = 'rgba(0, 0, 0, .28)';
    ctx.shadowBlur = type === 'line' ? 8 : 6;
    ctx.shadowOffsetY = type === 'doughnut' ? 6 : 3;
    ctx.shadowOffsetX = type === 'bar' && chart.options.indexAxis !== 'y' ? 2 : 0;
  },
  afterDatasetDraw(chart, args) {
    const { ctx } = chart; ctx.restore();
    if (args.meta.type !== 'bar' || args.meta.hidden) return;
    const horiz = chart.options.indexAxis === 'y';
    for (const el of args.meta.data) {
      const p = el.getProps(['x', 'y', 'base', 'width', 'height'], true);
      let x, y, w, h;
      if (horiz) { x = Math.min(p.base, p.x); w = Math.abs(p.x - p.base); y = p.y - p.height / 2; h = p.height; }
      else { x = p.x - p.width / 2; w = p.width; y = Math.min(p.y, p.base); h = Math.abs(p.base - p.y); }
      if (!(w > 1 && h > 1)) continue;
      const g = horiz ? ctx.createLinearGradient(0, y, 0, y + h) : ctx.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, 'rgba(255,255,255,.50)'); g.addColorStop(0.35, 'rgba(255,255,255,.12)');
      g.addColorStop(0.55, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.25)');
      ctx.save(); ctx.fillStyle = g; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.min(5, w / 2, h / 2)); else ctx.rect(x, y, w, h);
      ctx.fill(); ctx.restore();
    }
  },
};
function chartDefaults() {
  if (!depthRegistered && typeof Chart !== 'undefined') { Chart.register(depthPlugin); depthRegistered = true; }
  Chart.defaults.color = cssVar('--muted');
  Chart.defaults.borderColor = cssVar('--line');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.font.weight = 600;
  Chart.defaults.plugins.tooltip.backgroundColor = cssVar('--tip');
  Chart.defaults.plugins.tooltip.padding = 10;
  Chart.defaults.plugins.tooltip.cornerRadius = 10;
  Chart.defaults.elements.arc.borderColor = cssVar('--panel-solid');
  Chart.defaults.animation = false;
}

function renderCharts(dm) {
  if (typeof Chart === 'undefined') return;
  chartDefaults();
  const d = S.data;
  const tick = { callback: (v) => fmtMetric(v) };
  const tip = { callbacks: { label: (c) => `${c.dataset.label || c.label}: ${fmtMetric(c.parsed.y ?? c.parsed.x ?? c.parsed)}` } };

  // daily stacked by person
  const b = rangeBounds();
  const days = [];
  for (let x = sod(b.from); x < b.to && days.length < 120; x = addDays(x, 1)) days.push(isoDay(x));
  const devIds = [...new Set((d.daily || []).map((r) => r.device_id))];
  const byKey = {};
  for (const r of d.daily || []) byKey[r.device_id + '|' + String(r.d).slice(0, 10)] = metricOf(r);
  drawChart('ch-daily', {
    type: 'bar',
    data: {
      labels: days.map((x) => new Date(x + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', weekday: days.length <= 8 ? 'short' : undefined })),
      datasets: [{
        type: 'line', label: 'Everyone', stack: 'line', order: 0, tension: 0.42, borderWidth: 3, pointRadius: 0, pointHoverRadius: 5,
        borderColor: cssVar('--line-accent'), backgroundColor: cssVar('--line-fill'), fill: 'origin',
        data: days.map((x) => devIds.reduce((a, id) => a + (byKey[id + '|' + x] || 0), 0)),
      }].concat(devIds.map((id) => ({ label: devName(dm, id), stack: 'people', order: 1, backgroundColor: (dm[id] || {}).color || '#999', data: days.map((x) => byKey[id + '|' + x] || 0), borderRadius: 5, maxBarThickness: 34 }))),
    },
    options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { tooltip: tip, legend: { position: 'bottom', labels: { boxWidth: 10, usePointStyle: true } } }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, ticks: tick, grid: { color: cssVar('--rule') } } } },
  });

  // model mix
  const bm = (d.by_model || []).filter((m) => metricOf(m) > 0);
  const famIdx = {};
  drawChart('ch-models', {
    type: 'doughnut',
    data: {
      labels: bm.map((m) => modelLabel(m.model)),
      datasets: [{ data: bm.map(metricOf), backgroundColor: bm.map((m) => { const f = modelFamily(m.model); famIdx[f] = (famIdx[f] || 0) + 1; return shade(MODEL_COLORS[f] || "#7f8c8d", famIdx[f] - 1); }), borderWidth: 3, borderRadius: 4, hoverOffset: 6 }],
    },
    plugins: [{
      id: 'centerLabel',
      afterDraw(c) {
        const ds = c.data.datasets[0]; if (!ds || !ds.data.length) return;
        const tot = ds.data.reduce((a2, x) => a2 + x, 0); if (!tot) return;
        let bi = 0; ds.data.forEach((x, i) => { if (x > ds.data[bi]) bi = i; });
        const m = c.getDatasetMeta(0).data[0]; if (!m) return;
        const { ctx } = c, cx = m.x, cy = m.y;
        ctx.save(); ctx.textAlign = 'center'; ctx.fillStyle = cssVar('--ink');
        ctx.font = `600 12px ${getComputedStyle(document.body).fontFamily}`; ctx.fillText(String(c.data.labels[bi]), cx, cy - 12);
        ctx.font = `800 26px ${getComputedStyle(document.body).fontFamily}`; ctx.fillText(fmtPct((ds.data[bi] / tot) * 100), cx, cy + 16);
        ctx.restore();
      },
    }],
    options: { maintainAspectRatio: false, cutout: '64%', plugins: { legend: { position: 'right', labels: { boxWidth: 10, usePointStyle: true } }, tooltip: { callbacks: { label: (c) => { const tot = c.dataset.data.reduce((a, x) => a + x, 0); return `${c.label}: ${fmtMetric(c.parsed)} (${fmtPct(tot ? (c.parsed / tot) * 100 : 0)})`; } } } } },
  });

  // per person × model
  const models = [...new Set((d.by_device_model || []).map((r) => r.model))];
  const devs = [...new Set((d.by_device_model || []).map((r) => r.device_id))];
  const val = {};
  for (const r of d.by_device_model || []) val[r.device_id + '|' + r.model] = (val[r.device_id + '|' + r.model] || 0) + metricOf(r);
  devs.sort((a, b2) => models.reduce((s, m) => s + (val[b2 + '|' + m] || 0), 0) - models.reduce((s, m) => s + (val[a + '|' + m] || 0), 0));
  const famIdx2 = {};
  drawChart('ch-devmodel', {
    type: 'bar',
    data: {
      labels: devs.map((id) => devName(dm, id)),
      datasets: models.map((m) => { const f = modelFamily(m); famIdx2[f] = (famIdx2[f] || 0) + 1; return { label: modelLabel(m), backgroundColor: shade(MODEL_COLORS[f] || '#7f8c8d', famIdx2[f] - 1), data: devs.map((id) => val[id + '|' + m] || 0), borderRadius: 6, maxBarThickness: 34 }; }),
    },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtMetric(c.parsed.x)}` } }, legend: { position: 'bottom', labels: { boxWidth: 10 } } }, scales: { x: { stacked: true, ticks: tick }, y: { stacked: true, grid: { display: false } } } },
  });
}

function shade(hex, i) {
  if (!i) return hex;
  const n = parseInt(hex.slice(1), 16);
  const f = Math.min(0.65, 0.22 * i);
  const ch = (s) => Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * f);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

function renderHits(dm) {
  const hits = S.data.limit_hits || [];
  const titles = {};
  for (const s of S.data.sessions || []) titles[s.session_id] = s.project;
  $('#hits').innerHTML = `<thead><tr><th>When</th><th>Employee</th><th>Limit</th><th>Resets</th><th>Project</th></tr></thead><tbody>` +
    (hits.length ? hits.map((h) => `<tr><td>${esc(fmtDT(h.ts))}</td><td>${esc(devName(dm, h.device_id))}</td><td>${esc(bucketName(h.limit_type || 'limit'))}</td><td>${esc(fmtDT(h.resets_at))}</td><td class="title-cell">${esc(titles[h.session_id] || '—')}</td></tr>`).join('')
      : '<tr><td colspan="5" class="empty">Nobody hit a limit in this range.</td></tr>') + '</tbody>';
}

// ---------------- sessions ----------------
for (const id of ['#s-device', '#s-model', '#s-kind', '#s-off']) $(id).onchange = () => renderSessions();
$('#s-q').oninput = () => renderSessions();

function hourStrip(hours) {
  const on = new Set((hours || []).map(Number));
  return `<span class="hstrip" title="${esc([...on].map(hourLabel).join(', ') || 'no responses')}">${[...Array(24).keys()].map((h) => `<i class="${on.has(h) ? (isOffHour(h) ? 'on off' : 'on') : ''}"></i>`).join('')}</span>`;
}

function renderSessions() {
  const d = S.data, dm = deviceMap();
  const devSel = $('#s-device'), modSel = $('#s-model');
  const keepD = devSel.value, keepM = modSel.value;
  devSel.innerHTML = '<option value="">Everyone</option>' + (d.devices || []).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  const models = [...new Set((d.by_model || []).map((m) => m.model).concat((d.sessions || []).flatMap((s) => Object.keys(s.models || {}))))];
  modSel.innerHTML = '<option value="">All models</option><option value="__fable">Any Fable / Mythos</option>' + models.map((m) => `<option value="${esc(m)}">${esc(modelLabel(m))}</option>`).join('');
  devSel.value = keepD; modSel.value = keepM;
  const q = $('#s-q').value.trim().toLowerCase(), kind = $('#s-kind').value, offOnly = $('#s-off').checked;
  const rows = (d.sessions || []).filter((s) => {
    if (devSel.value && s.device_id !== devSel.value) return false;
    const ms = Object.keys(s.models || {});
    if (modSel.value === '__fable' && !ms.some(isFable)) return false;
    if (modSel.value && modSel.value !== '__fable' && !ms.includes(modSel.value)) return false;
    if (kind && `${s.source || ''}/${s.kind || 'local'}` !== kind && !(kind === 'desktop/cloud' && s.kind === 'cloud')) return false;
    if (q && !(`${s.project || ''}`.toLowerCase().includes(q))) return false;
    if (offOnly && !sessionOff(s)) return false;
    return true;
  });
  S.sessionRows = rows;
  $('#sessions').innerHTML = `<thead><tr><th>Started</th><th>Last active</th><th>Employee</th><th>Project</th><th>Type</th><th>Models</th><th>Active hours</th><th class="num">Prompts</th><th class="num">Responses</th><th class="num">Tokens</th><th class="num" title="≈ % of one weekly limit">Limit used</th></tr></thead><tbody>` +
    (rows.length ? rows.map((s, i) => `<tr data-i="${i}">
      <td class="small">${esc(fmtDT(s.first_ts))}</td>
      <td class="small">${esc(fmtDT(s.last_ts))}</td>
      <td><div class="who"><span class="sw" style="background:${(dm[s.device_id] || {}).color || '#999'}"></span>${esc(devName(dm, s.device_id))}</div></td>
      <td class="title-cell">${esc(s.project || '—')}${sessionOff(s) ? ' ' + offPill : ''}</td>
      <td>${esc(typeLabel(s.source, s.kind))}</td>
      <td>${Object.keys(s.models || {}).map(pill).join('') || '—'}</td>
      <td>${hourStrip(s.hours)}</td>
      <td class="num">${s.prompts ? Number(s.prompts).toLocaleString() : '<span class="muted">—</span>'}</td>
      <td class="num">${Number(s.n || 0).toLocaleString()}</td>
      <td class="num">${s.kind === 'cloud' && !s.tok ? '<span class="muted" title="Cloud sessions run on Anthropic servers; token counts are not available locally">n/a</span>' : esc(fmtTok(s.tok))}</td>
      <td class="num">${s.kind === 'cloud' ? ((v) => (v ? '≈ ' + esc(fmtSmall(v)) : '<span class="muted">n/a</span>'))(cloudPct(s.session_id)) : esc(fmtLimit(s.cost))}</td></tr>`).join('')
      : '<tr><td colspan="11" class="empty">No sessions match.</td></tr>') + '</tbody>';
}
const cloudPct = (id) => (S.pm || []).reduce((a, p) => a + (p.cloud || []).filter((c) => c.session_id === id).reduce((x, c) => x + Number(c.pct), 0), 0);
function sessionOff(s) {
  if ((s.hours || []).some((h) => isOffHour(Number(h)))) return true;
  return S.work.offDays.length && [s.first_ts, s.last_ts].some((t) => t && S.work.offDays.includes(new Date(t).getDay()));
}
$('#sessions').onclick = (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (tr && S.sessionRows) openTimeline(S.sessionRows[Number(tr.dataset.i)]);
};

// Session timeline: every prompt and the model responses that followed it.
async function openTimeline(s) {
  const dm = deviceMap();
  const heading = `${s.project || 'Session'} · ${devName(dm, s.device_id)}`;
  openModal(`<h2>${esc(heading)}</h2><p class="muted">Loading timeline…</p>`, true);
  let det;
  try { det = await bridge.sessionDetail(s.session_id, TZ); } catch (e) {
    $('#modal-card').innerHTML = `<h2>${esc(heading)}</h2><p class="err">${esc(/admin_session_detail|function/i.test(e.message) ? 'Update the database first: run the new supabase/schema.sql in Supabase → SQL Editor.' : e.message)}</p><div class="modal-actions"><button class="btn" id="m-close">Close</button></div>`;
    $('#m-close').onclick = closeModal; return;
  }
  const calls = (det.calls || []).map((c) => ({ ...c, ts: Date.parse(c.t), cost: Number(c.cost) || 0, tok: Number(c.i) + Number(c.o) + Number(c.cw) + Number(c.cr) }));
  const plist = (det.prompts || []).map((p) => ({ t: Date.parse(p.t), x: typed(p.x) })).filter((p) => !isNaN(p.t));
  const prompts = plist.map((p) => p.t);
  const turns = [];
  if (prompts.length) {
    let j = 0;
    const pre = [];
    while (j < calls.length && calls[j].ts < prompts[0]) pre.push(calls[j++]);
    if (pre.length) turns.push({ t: pre[0].ts, calls: pre, prompt: false });
    prompts.forEach((p, i) => {
      const end = i + 1 < prompts.length ? prompts[i + 1] : Infinity;
      const cs = [];
      while (j < calls.length && calls[j].ts < end) cs.push(calls[j++]);
      turns.push({ t: p, calls: cs, prompt: true, x: plist[i].x });
    });
  } else {
    for (const c of calls) {   // no prompt times (older tracker / cloud): group bursts of activity
      const last = turns[turns.length - 1];
      if (last && c.ts - last.calls[last.calls.length - 1].ts < 5 * 60 * 1000) last.calls.push(c);
      else turns.push({ t: c.ts, calls: [c], prompt: false });
    }
  }
  for (const t of turns) {
    t.cost = t.calls.reduce((a, c) => a + c.cost, 0);
    t.tok = t.calls.reduce((a, c) => a + c.tok, 0);
    t.end = t.calls.length ? t.calls[t.calls.length - 1].ts : t.t;
    t.models = [...new Set(t.calls.map((c) => c.m))];
    t.off = isOffTime(t.t);
  }
  S.turns = turns;
  const totCost = calls.reduce((a, c) => a + c.cost, 0), totTok = calls.reduce((a, c) => a + c.tok, 0);
  const offTurns = turns.filter((t) => t.off).length;
  const first = Math.min(...[prompts[0], calls[0] && calls[0].ts].filter((x) => x != null));
  const last = Math.max(...[prompts[prompts.length - 1], calls.length && calls[calls.length - 1].ts].filter((x) => x));
  let html = '', day = '';
  turns.slice(0, 3000).forEach((t, i) => {
    const dk = fmtDay(t.t);
    if (dk !== day) {
      day = dk;
      const dayTurns = turns.filter((x) => fmtDay(x.t) === dk);
      html += `<tr class="grp"><td colspan="7"><b>${esc(dk)}</b> <span class="muted small">· ${dayTurns.filter((x) => x.prompt).length} prompt(s) · ${esc(fmtLimit(dayTurns.reduce((a, x) => a + x.cost, 0)))} of the limit</span></td></tr>`;
    }
    html += `<tr class="turn${t.off ? ' offrow' : ''}" data-t="${i}">
      <td class="mono">${esc(fmtTime(t.t, true))}</td>
      <td class="ptext">${t.prompt ? (t.x ? esc(brief(t.x)) : '<span class="muted">Prompt (text not recorded)</span>') : '<span class="muted">' + (prompts.length ? 'Before first recorded prompt' : 'Activity') + '</span>'}${t.off ? ' ' + offPill : ''}</td>
      <td>${t.models.map(pill).join('') || '<span class="muted">no response</span>'}</td>
      <td class="num">${t.calls.length}</td>
      <td class="num">${t.calls.length ? esc(fmtDur(t.end - t.t)) : '—'}</td>
      <td class="num">${esc(fmtTok(t.tok))}</td>
      <td class="num">${esc(fmtLimit(t.cost))}</td></tr>`;
  });
  $('#modal-card').innerHTML = `<div class="card-h"><h2>${esc(heading)}</h2><button class="btn sm" id="m-close">Close</button></div>
    <div class="kv tl-kv">
      <div>Employee</div><div><span class="sw" style="display:inline-block;background:${(dm[s.device_id] || {}).color || '#999'}"></span> ${esc(devName(dm, s.device_id))}</div>
      <div>Project · type</div><div>${esc(s.project || '—')} · ${esc(typeLabel(s.source, s.kind))}</div>
      <div>First → last activity</div><div>${calls.length || prompts.length ? esc(fmtDay(first) + ' ' + fmtTime(first)) + ' → ' + esc(fmtDay(last) + ' ' + fmtTime(last)) : '—'}</div>
      <div>Prompts</div><div>${prompts.length ? prompts.length.toLocaleString() : '<span class="muted">not available: a cloud session keeps its prompts on the servers of Anthropic</span>'}${offTurns ? ` · <b class="badtext">${offTurns} outside office hours</b>` : ''}</div>
      <div>Model responses</div><div>${calls.length.toLocaleString()} · ${esc(fmtTok(totTok))} tokens · ≈ ${esc(fmtLimit(totCost))} of a weekly limit</div>
    </div>
    <p class="muted small">Times are your local time (${esc(TZ)}). Click a row to see the whole prompt and each model response. Prompts sent before you turned prompt text on have no text.</p>
    <div class="table-wrap tl"><table class="tbl" id="tl"><thead><tr><th>Time</th><th>What</th><th>Models</th><th class="num">Responses</th><th class="num">Took</th><th class="num">Tokens</th><th class="num">Limit used</th></tr></thead>
    <tbody>${html || '<tr><td colspan="7" class="empty">Nothing recorded for this session in the database.</td></tr>'}</tbody></table></div>
    ${turns.length > 3000 ? '<p class="muted small">Showing the first 3,000 entries.</p>' : ''}`;
  $('#m-close').onclick = closeModal;
  $('#tl').onclick = (e) => {
    const tr = e.target.closest('tr.turn');
    if (!tr) return;
    const nx = tr.nextElementSibling;
    if (nx && nx.classList.contains('calls')) { nx.remove(); return; }
    const t = S.turns[Number(tr.dataset.t)];
    const inner = t.calls.slice(0, 500).map((c) => `<tr><td class="mono">${esc(fmtTime(c.ts, true))}</td><td>${pill(c.m)}${c.sc ? ' <span class="pill" title="Response inside a subagent">subagent</span>' : ''}</td>
      <td class="num">${esc(fmtTok(Number(c.i) + Number(c.cw)))} in</td><td class="num">${esc(fmtTok(c.o))} out</td><td class="num">${esc(fmtTok(c.cr))} cached</td><td class="num">${esc(fmtLimit(c.cost))}</td></tr>`).join('');
    tr.insertAdjacentHTML('afterend', `<tr class="calls"><td colspan="7">${t.x ? `<div class="pfull">${esc(t.x)}</div>` : ''}<table class="tbl sub">${inner || '<tr><td class="empty">No model response after this prompt.</td></tr>'}</table>${t.calls.length > 500 ? '<p class="muted small">First 500 shown.</p>' : ''}</td></tr>`);
  };
}

// ---------------- prompts ----------------
S.pr = { rows: [], more: false, seq: 0 };
async function loadPrompts(reset, older) {
  const b = rangeBounds(), seq = ++S.pr.seq;
  if (reset) { S.pr.rows = []; S.pr.more = false; $('#prompts').innerHTML = '<div class="empty">Loading…</div>'; }
  if (!older && !reset && S.pr.rows.length > 100) return;        // reading older pages: do not jump back
  try {
    const r = await bridge.prompts({ from: b.from.toISOString(), to: b.to.toISOString(), device: $('#p-device').value || null, account: S.account || null,
      q: $('#p-q').value.trim(), before: older && S.pr.rows.length ? S.pr.rows[S.pr.rows.length - 1].t : null, limit: 100 });
    if (seq !== S.pr.seq) return;
    S.pr.rows = older ? S.pr.rows.concat(r.prompts) : r.prompts;
    S.pr.more = r.prompts.length === 100;
    renderPrompts();
  } catch (e) { if (seq === S.pr.seq) $('#prompts').innerHTML = `<div class="empty">${esc(/admin_prompts|function/i.test(e.message) ? 'Update the database first: run the new supabase/schema.sql in Supabase → SQL Editor.' : e.message)}</div>`; }
}
function renderPrompts() {
  const dm = deviceMap(), sel = $('#p-device'), keep = sel.value;
  sel.innerHTML = '<option value="">Everyone</option>' + ((S.data && S.data.devices) || []).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  sel.value = keep;
  const open = new Set($$('#prompts .pitem.open').map((x) => x.dataset.id));
  $('#p-note').textContent = `${S.range === 'planweek' ? 'Last 7 days' : rangeBounds().label}. Newest first. ${((S.data && S.data.settings) || {}).prompt_text === true ? 'Cloud sessions and the Chat tab have no text.' : 'Prompt text is off: turn it on in Settings → Prompt text.'}`;
  let day = '';
  $('#prompts').innerHTML = S.pr.rows.map((p) => {
    const d = fmtDay(p.t), h = d === day ? '' : `<div class="pday">${esc(d)}</div>`; day = d;
    const pl = (S.pm || []).find((x) => (x.accounts || []).includes(p.a));
    return `${h}<div class="pitem${open.has(p.id) ? ' open' : ''}" data-id="${esc(p.id)}"><div class="ptime mono">${esc(fmtTime(p.t, true))}</div>
      <div class="pmain"><div class="pmeta"><span class="sw" style="background:${(dm[p.d] || {}).color || '#999'}"></span><b>${esc(devName(dm, p.d))}</b><span class="muted small">${esc(p.project || '')} · ${esc(typeLabel(p.src, p.kind))}</span>${isOffTime(p.t) ? offPill : ''}</div>
        <div class="pbody">${p.x ? esc(typed(p.x)) : '<span class="muted">text not recorded</span>'}</div></div>
      <div class="pcost">${(p.models || []).map(pill).join('')}<b>${esc(fmtLimit(p.cost, pl && pl.rate))}</b><span class="muted small">${Number(p.n || 0)} responses · ${esc(fmtTok(p.tok))}</span></div></div>`;
  }).join('') || '<div class="empty">No prompts in this range.</div>';
  $('#p-more').classList.toggle('hidden', !S.pr.more);
}
$('#prompts').onclick = (e) => { const el = e.target.closest('.pitem'); if (el && !String(window.getSelection())) el.classList.toggle('open'); };
$('#p-more').onclick = () => loadPrompts(false, true);
$('#p-device').onchange = () => loadPrompts(true);
$('#p-q').oninput = () => { clearTimeout(S.pr.t); S.pr.t = setTimeout(() => loadPrompts(true), 350); };

// ---------------- team ----------------
$('#add-dev').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('#add-dev-name').value.trim();
  if (!name) return;
  try {
    const r = await bridge.createDevice(name);
    $('#add-dev-name').value = '';
    showCode(r, 'New laptop added');
    refresh(true);
  } catch (err) { toast(err.message); }
};

function showCode(r, title) {
  openModal(`<h2>${esc(title)}: ${esc(r.name)}</h2>
    <p class="muted">Install Claude Usage Tracker on ${esc(r.name)}'s laptop, open it, and paste this setup code. It is shown only once — it contains this laptop's secret key.</p>
    <textarea rows="5" readonly id="code-box">${esc(r.code)}</textarea>
    <div class="modal-actions"><button class="btn" id="m-close">Close</button><button class="btn primary" id="m-copy">Copy code</button></div>`);
  $('#m-copy').onclick = async () => { await bridge.copy(r.code); toast('Setup code copied'); };
  $('#m-close').onclick = closeModal;
}
function openModal(html, wide) { $('#modal-card').innerHTML = html; $('#modal-card').classList.toggle('wide', !!wide); $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-card').innerHTML = ''; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal(); });
$('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };

function confirmBox(text, okLabel, danger) {
  return new Promise((res) => {
    openModal(`<p>${text}</p><div class="modal-actions"><button class="btn" id="c-no">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="c-yes">${esc(okLabel)}</button></div>`);
    $('#c-no').onclick = () => { closeModal(); res(false); };
    $('#c-yes').onclick = () => { closeModal(); res(true); };
  });
}
function promptBox(title, value) {
  return new Promise((res) => {
    openModal(`<h2>${esc(title)}</h2><input id="p-in" style="width:100%" value="${esc(value || '')}" /><div class="modal-actions"><button class="btn" id="p-no">Cancel</button><button class="btn primary" id="p-yes">Save</button></div>`);
    const inp = $('#p-in'); inp.focus(); inp.select();
    $('#p-no').onclick = () => { closeModal(); res(null); };
    $('#p-yes').onclick = () => { const v = inp.value.trim(); closeModal(); res(v || null); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') $('#p-yes').click(); };
  });
}

function renderTeam() {
  const d = S.data, am = accountMap(), dm = deviceMap();
  const devs = d.devices || [];
  $('#devices').innerHTML = `<thead><tr><th>Employee</th><th>Status</th><th>Computer</th><th>Claude account</th><th>Agent</th><th>Protection</th><th title="Can this laptop read the plan's limit % every minute?">Live limit %</th><th>Added</th><th></th></tr></thead><tbody>` +
    (devs.length ? devs.map((x) => {
      const st = x.revoked_at ? '<span class="st rev"></span> revoked' : x.online ? '<span class="st on"></span> online' : x.last_seen_at ? `<span class="st off"></span> offline · ${esc(fmtAgo(x.last_seen_at))}` : '<span class="st off"></span> waiting for first sync';
      const acc = am[x.account_uuid];
      const pend = x.status && x.status.pending ? ` · ${x.status.pending} pending` : '';
      return `<tr><td><div class="who"><span class="sw" style="background:${dm[x.id].color}"></span><b>${esc(x.name)}</b></div></td>
        <td><div class="who">${st}</div></td>
        <td class="small">${esc(x.hostname || '—')}${x.os_user ? ' · ' + esc(x.os_user) : ''}</td>
        <td class="small">${esc(acc ? acc.email || acc.account_uuid : x.account_uuid || '—')}</td>
        <td class="small">${esc(x.agent_version ? 'v' + x.agent_version : '—')}${esc(pend)}</td>
        <td>${guardBadge(x.status && x.status.guard)}</td>
        <td>${liveBadge(x.status || {})}</td>
        <td class="small">${esc(fmtDT(x.created_at))}</td>
        <td><div class="row-actions">
          <button class="btn sm" data-act="code" data-id="${esc(x.id)}">New code</button>
          <button class="btn sm" data-act="rename" data-id="${esc(x.id)}">Rename</button>
          <button class="btn sm" data-act="${x.revoked_at ? 'restore' : 'revoke'}" data-id="${esc(x.id)}">${x.revoked_at ? 'Restore' : 'Revoke'}</button>
          <button class="btn sm danger" data-act="delete" data-id="${esc(x.id)}">Delete</button></div></td></tr>`;
    }).join('') : '<tr><td colspan="9" class="empty">No laptops yet. Type a name above and click “Add”.</td></tr>') + '</tbody>';
  const accs = d.accounts || [];
  $('#accounts').innerHTML = `<thead><tr><th>Email</th><th>Name</th><th>Organisation</th><th>Plan</th><th>Laptops now</th><th>First seen</th><th>Last seen</th><th></th></tr></thead><tbody>` +
    (accs.length ? accs.map((a) => `<tr><td>${esc(a.email || '—')}</td><td>${esc(a.display_name || '')}</td><td class="small">${esc(a.org_name || a.org_uuid || '')}</td><td class="small">${esc((a.plan_tier || '').replace(/^default_claude_/, '').replace(/_/g, ' '))}</td><td class="small">${devs.filter((x) => x.account_uuid === a.account_uuid && !x.revoked_at).length}</td><td class="small">${esc(fmtDT(a.first_seen_at))}</td><td class="small">${esc(fmtAgo(a.last_seen_at))}</td>
      <td><button class="btn sm danger" data-acct="${esc(a.account_uuid)}">Remove</button></td></tr>`).join('')
      : '<tr><td colspan="8" class="empty">No Claude account reported yet.</td></tr>') + '</tbody>';
}

function liveBadge(s) {
  const why = 'This laptop reads the exact limit % every minute only while Claude Code is signed in in a terminal (run: claude, then /login).';
  if (s.oauth === 'ok') return '<span class="pill good" title="Reads the exact limit % every minute">live</span>';
  if (s.oauth === 'no-login') return `<span class="pill" title="${esc(why)}">terminal not signed in</span>`;
  if (s.oauth === 'expired') return `<span class="pill bad" title="${esc((s.oauth_error || '') + ' — ' + why)}">sign-in expired</span>`;
  if (s.oauth === 'off') return '<span class="pill">off</span>';
  if (s.oauth === 'keychain') return '<span class="pill" title="On a Mac, Claude Code keeps its sign-in in the Keychain. The tracker never reads the Keychain, so this laptop uses the estimate.">Mac: estimate</span>';
  if (s.oauth === 'error' || s.oauth_error) return `<span class="pill bad" title="${esc(s.oauth_error || '')}">error</span>`;
  return '<span class="muted small" title="Older tracker version">—</span>';
}

$('#accounts').onclick = async (e) => {
  const b = e.target.closest('button[data-acct]');
  if (!b) return;
  const a = (S.data.accounts || []).find((x) => x.account_uuid === b.dataset.acct) || {};
  const using = (S.data.devices || []).filter((x) => x.account_uuid === a.account_uuid && !x.revoked_at).map((x) => x.name);
  const ok = await confirmBox(`Remove <b>${esc(a.email || a.account_uuid)}</b>?<br><br>This deletes its saved limit readings and all usage, sessions and prompt times recorded on this account. It cannot be undone.` +
    (using.length ? `<br><br><b>Note:</b> ${esc(using.join(', '))} still ${using.length > 1 ? 'use' : 'uses'} this account, so it will show up again with new usage on their next sync.` : ''), 'Remove account', true);
  if (!ok) return;
  try { await bridge.deleteAccount(a.account_uuid); toast('Account removed'); if (S.account === a.account_uuid) { S.account = ''; localSet('account', ''); } refresh(true); }
  catch (err) { toast(/admin_delete_account|function/i.test(err.message) ? 'Run the new supabase/schema.sql in Supabase first' : err.message); }
};

$('#devices').onclick = async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const id = b.dataset.id, dev = (S.data.devices || []).find((x) => x.id === id) || {};
  try {
    if (b.dataset.act === 'code') {
      if (!(await confirmBox(`Create a new setup code for <b>${esc(dev.name)}</b>? The old code stops working immediately.`, 'Create new code'))) return;
      showCode(await bridge.rotateDevice(id), 'New setup code');
    } else if (b.dataset.act === 'rename') {
      const n = await promptBox('Rename laptop', dev.name);
      if (n) await bridge.updateDevice({ id, name: n });
    } else if (b.dataset.act === 'revoke') {
      if (!(await confirmBox(`Stop accepting data from <b>${esc(dev.name)}</b>? Existing history is kept.`, 'Revoke', true))) return;
      await bridge.updateDevice({ id, revoked: true });
    } else if (b.dataset.act === 'restore') {
      await bridge.updateDevice({ id, revoked: false });
    } else if (b.dataset.act === 'delete') {
      if (!(await confirmBox(`Delete <b>${esc(dev.name)}</b> and ALL of its usage history? This cannot be undone.`, 'Delete forever', true))) return;
      await bridge.deleteDevice(id);
    }
    refresh(true);
  } catch (err) { toast(err.message); }
};

// ---------------- this computer ----------------
function localStatusHtml(st) {
  const a = st.agent;
  if (!st.configured) {
    return `<div class="card"><h2>This computer is not tracked</h2><p class="muted">Usage on this computer is not reported yet.</p>
      ${st.admin ? '<button class="btn primary" id="btn-track-here">Track this computer too</button>' : ''}</div>`;
  }
  if (!a) return '<div class="card loading-card"><div class="orb"><span></span></div><p class="muted">Starting the tracker…</p></div>';
  const days = Object.keys(a.stats || {}).sort().slice(-14);
  const today = a.today || {};
  const todayRows = Object.entries(today).map(([m, r]) => ({ m, ...r, t: r.i + r.o + r.cw + r.cr })).sort((x, y) => y.cost - x.cost);
  const tTok = todayRows.reduce((s2, r) => s2 + r.t, 0), tN = todayRows.reduce((s2, r) => s2 + r.n, 0), tCost = todayRows.reduce((s2, r) => s2 + r.cost, 0);
  const g = st.guard || {};
  const prot = !g.checked_at ? 'Checking…' : g.watchdog === 'machine' && g.autostart ? 'Protected' : g.watchdog === 'dev' ? 'Dev mode' : (g.watchdog === 'user' || g.watchdog === 'machine') ? 'User-level' : 'Weak';
  const ok = !a.revoked && !a.last_error;
  const err = a.revoked ? '<div class="notice bad">This laptop was removed or its code was revoked by the admin, so nothing is being uploaded. <a href="#" class="new-code-link">Send a new request</a> to connect again — all history is uploaded again automatically.</div>'
    : a.last_error ? `<div class="notice bad">Sync problem: ${esc(a.last_error)} — data is kept and retried every 10 s.</div>` : '';
  const dayTot = days.map((dk) => { const ms = a.stats[dk]; return { dk, ms, t: Object.values(ms).reduce((s2, r) => s2 + r.i + r.o + r.cw + r.cr, 0), n: Object.values(ms).reduce((s2, r) => s2 + r.n, 0), c: Object.values(ms).reduce((s2, r) => s2 + r.cost, 0) }; });
  const maxC = Math.max(1e-9, ...dayTot.map((x) => x.c));
  const cols = dayTot.length ? dayTot.map((x) => {
    const d = new Date(x.dk + 'T00:00');
    const off = S.work.offDays.includes(d.getDay());
    return `<div class="col${off ? ' off' : ''}" title="${esc(d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }))}: ${x.n} responses · ${fmtTok(x.t)} tokens">
        <div class="cv">${x.n || ''}</div><div class="cbar"><i style="height:${Math.max(x.c ? 4 : 0, (x.c / maxC) * 100).toFixed(1)}%"></i></div>
        <div class="cl">${esc(d.toLocaleDateString(undefined, { day: 'numeric' }))}<small>${esc(d.toLocaleDateString(undefined, { weekday: 'short' }))}</small></div></div>`;
  }).join('') : '<div class="empty">No history yet.</div>';
  const models = todayRows.length ? todayRows.map((r) => `<div class="mrow"><div class="mname">${pill(r.m)}</div>
      <div class="bar b3d"><i style="width:${(tCost ? (r.cost / tCost) * 100 : 0).toFixed(1)}%;background-color:${MODEL_COLORS[modelFamily(r.m)] || '#888'}"></i></div>
      <div class="mval"><b>${r.n}</b><span class="muted small"> responses · ${fmtTok(r.t)}</span></div></div>`).join('')
    : '<div class="empty">No Claude usage today yet.</div>';
  const tiles = [
    ...myTiles(a.usage),
    ['Responses today', tN.toLocaleString(), 'model replies on this computer', 't2'],
    ['Tokens today', fmtTok(tTok), `${fmtTok(todayRows.reduce((s2, r) => s2 + r.o, 0))} written by Claude`, 't3'],
    ['Always on', prot, guardText(st.guard).split(' · ')[0], prot === 'Protected' ? 't5' : 't1'],
  ].map(([l, v, sub, c]) => `<div class="kpi ${c}"><div class="l">${esc(l)}</div><div class="v">${esc(v)}</div><div class="s">${esc(sub)}</div></div>`).join('');
  return `${err}
    <div class="emp-hero ${ok ? 'ok' : 'bad'}">
      <div class="hero-badge">${ok ? '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M12 7v6M12 17h.01"/></svg>'}</div>
      <div class="hero-txt"><div class="hk">${ok ? 'Tracking is on' : 'Needs attention'}</div>
        <div class="ht">${esc(st.deviceName || 'This computer')}</div>
        <div class="hs">Last sync ${esc(fmtAgo(a.last_sync_at))} · ${a.pending ? a.pending + ' item(s) waiting' : 'everything uploaded'} · Claude account ${esc(a.account ? a.account.email || 'detected' : 'not detected')}</div></div>
    </div>
    <div class="kpis emp-tiles">${tiles}</div>
    ${myUsageHtml(a.usage)}
    <div class="grid-2">
      <div class="card"><div class="card-h"><h2>Last 14 days</h2><span class="muted small">responses per day · bar height = how heavy the usage was</span></div><div class="cols">${cols}</div></div>
      <div class="card"><div class="card-h"><h2>Today by model</h2></div><div class="mlist">${models}</div></div>
    </div>
    ${noticeHtml(a.policy)}
    <div class="card"><div class="card-h"><h2>Details</h2></div><div class="kv">
      <div>Employee</div><div><b>${esc(st.deviceName || '—')}</b></div>
      <div>Claude Code transcripts</div><div>${a.files} file(s), ${a.sessions} session(s)</div>
      <div>Claude desktop data</div><div>${a.roots && a.roots.length ? 'found' : '<span class="muted">not found (only terminal usage will be tracked)</span>'}</div>
      <div>Always on</div><div>${esc(guardText(st.guard))}</div>
      <div>Version</div><div>${esc(st.version || '')} · by ${esc(st.publisher || 'Wixpa Products')}</div>
    </div></div>`;
}

// ---- the person's own share of the weekly limits
function myTiles(u) {
  const l = (u && u.accounts) || [];
  if (!l.length) return [];
  const cur = l.find((x) => x.current) || l[0];
  return [['Your weekly use', '≈ ' + fmtSmall(cur.mine), `of the weekly limit · ${fmtPct(Number(cur.now) || 0)} used by everyone`, 't1'], ['Your use today', '≈ ' + fmtSmall(l.reduce((s2, x) => s2 + Number(x.today || 0), 0)), 'of a weekly limit', 't5']];
}
function myUsageHtml(u) {
  const l = (u && u.accounts) || [];
  if (!l.length) return '';
  return `<div class="card"><div class="card-h"><h2>Your share of the weekly limit</h2><span class="muted small">since each account's last reset · ≈ estimate</span></div>${l.map((x) => {
    const now = Number(x.now) || 0, mine = Math.min(now, Number(x.mine) || 0);
    return `<div class="myrow"><div class="myhead"><b>${esc(x.email || 'Claude account')}</b>${x.current ? ' <span class="pill good">in use now</span>' : ''}<span class="muted small">${esc(x.resets_at ? fmtIn(x.resets_at) : '')}</span></div>
      <div class="stack b3d"><i style="width:${mine.toFixed(2)}%;background-color:${COLORS[0]}"></i><i class="untracked" style="width:${Math.max(0, now - mine).toFixed(2)}%"></i></div>
      <div class="myfoot"><span><b>≈ ${esc(fmtSmall(mine))}</b> you${Number(x.cloud) >= 0.05 ? ` (cloud sessions ≈ ${esc(fmtSmall(x.cloud))})` : ''}</span><span>${esc(fmtPct(Math.max(0, now - mine)))} others</span><span>${esc(fmtPct(Math.max(0, 100 - now)))} left</span></div></div>`;
  }).join('')}</div>`;
}
const seesText = (pol) => !!(pol && pol.prompt_text);
function noticeList(pol) {
  return `<ul class="nlist">${seesText(pol) ? '<li><b>The prompts you type in Claude Code</b> on this computer, with their time. Passwords, keys and card numbers are blanked first, but please do not paste them.</li>' : ''}
    <li>Models, token counts, project folder names and your share of the weekly limit.</li>
    <li><b>When a cloud session was open</b> in the Claude app, or claude.ai was in front in a browser${isMac() || (S.st && S.st.platform === 'linux') ? ' (browser: Windows only)' : ''}: only the time, never what was in it.</li></ul>
    <p class="muted small">Not collected: Claude's answers, your files, chats in the Chat tab, other websites, screenshots, or keystrokes.</p>`;
}
function noticeHtml(pol) {
  const at = seesText(pol) && pol.prompt_since;
  return `<div class="card"><div class="card-h"><h2>What your admin can see</h2>${at ? `<span class="muted small">prompt text since ${esc(fmtDT(at))}</span>` : ''}</div>${noticeList(pol)}</div>`;
}
function renderLocal() {
  if (!S.st) return;
  const html = localStatusHtml(S.st);
  if (S.view === 'employee') {
    $('#emp-sub').textContent = S.st.deviceName ? `Tracking ${S.st.deviceName}'s Claude usage` : 'Tracking Claude usage';
    $('#emp-status').innerHTML = html;
    const a = S.st.agent;
    $('#emp-live').className = 'live ' + (a && !a.last_error && !a.revoked ? 'ok' : a ? 'bad' : '');
    $('#emp-live-text').textContent = !a ? 'Starting…' : a.revoked ? 'Disconnected' : a.last_error ? 'Retrying…' : 'Live · synced ' + fmtAgo(a.last_sync_at);
    $('#emp-close-hint').textContent = isMac() ? 'This window can be closed — tracking continues from the menu bar.' : S.st.platform === 'linux' ? 'This window can be closed — tracking continues in the background (tray).' : 'This window can be closed — tracking continues in the background.';
  } else if (S.view === 'admin' && S.tab === 'local') {
    $('#local-status').innerHTML = html;
    const b = $('#btn-track-here');
    if (b) b.onclick = async () => {
      const n = await promptBox('Name for this computer', 'Owner laptop');
      if (!n) return;
      try { S.st = await bridge.trackThisComputer(n); toast('This computer is now tracked'); renderLocal(); refresh(true); } catch (e) { toast(e.message); }
    };
  }
}

// ---------------- automatic updates ----------------
function updateHtml() {
  const u = S.st.update || {}, pol = ((S.data && S.data.settings) || {}).update_policy || {}, devs = ((S.data && S.data.devices) || []).filter((x) => !x.revoked_at);
  const have = devs.filter((x) => x.agent_version === (u.latest || S.st.version)).length;
  const txt = u.error ? 'Could not check: ' + u.error : !u.latest ? 'Not checked yet' : `Newest version ${u.latest} · on ${have} of ${devs.length} laptops`;
  const mine = { ready: 'Downloaded here, installs when this window is closed.', 'needs-installer': 'This one needs the full installer once.', 'failed-here': 'It did not start properly here, so this computer went back to the last good version.' }[u.state] || '';
  const fresh = u.latest && have < devs.length && pol.approved !== u.latest && pol.blocked !== u.latest;
  return `<div>${esc(txt)} ${esc(mine)}</div>
    <div class="row-actions" style="justify-content:flex-start;margin-top:6px"><button class="btn sm" id="up-check">Check now</button>
      ${u.state === 'ready' && u.downloaded ? '<button class="btn sm primary" id="up-here">Install here now</button>' : ''}
      ${fresh ? '<button class="btn sm primary" id="up-all">Send to everyone now</button>' : ''}
      ${u.latest && u.version === u.latest && u.version !== u.shell && pol.blocked !== u.latest ? '<button class="btn sm danger" id="up-back">Take this version back</button>' : ''}
      <label class="inline small"><input type="checkbox" id="up-pause" ${pol.paused ? 'checked' : ''}/> pause for employees</label></div>
    <div class="muted small">Your computer gets a new version first. Everyone else gets it by itself ${Number(pol.hold_hours ?? 24)} hours later, at a quiet moment.</div>`;
}
function wireUpdates() {
  const pol = () => ({ ...(((S.data && S.data.settings) || {}).update_policy || {}) });
  const save = async (p, msg) => { try { await bridge.setSetting('update_policy', p); toast(msg); await refresh(true); renderSettings(); } catch (e) { toast(e.message); } };
  const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
  on('#up-check', async () => { try { S.st.update = await bridge.checkUpdate(); } catch (e) { toast(e.message); } renderSettings(); });
  on('#up-here', () => bridge.installUpdate().catch((e) => toast(e.message)));
  on('#up-all', async () => { if (await confirmBox(`Send version <b>${esc(S.st.update.latest)}</b> to every laptop now, without the waiting time?`, 'Send to everyone')) save({ ...pol(), approved: S.st.update.latest, paused: false }, 'Laptops update within half an hour'); });
  on('#up-back', async () => { if (await confirmBox(`Take version <b>${esc(S.st.update.latest)}</b> back? Every laptop returns to its installed version.`, 'Take back', true)) save({ ...pol(), blocked: S.st.update.latest, approved: null }, 'Laptops go back within a few minutes'); });
  $('#up-pause').onchange = (e) => save({ ...pol(), paused: e.target.checked }, e.target.checked ? 'Updates are paused for employees' : 'Updates are on');
}

// ---------------- settings ----------------
function renderSettings() {
  const st = S.st;
  if (!st || !st.admin) return;
  $('#settings-body').innerHTML = `<div class="kv">
      <div>Server</div><div class="mono">${esc(st.admin.serverUrl)}</div>
      <div>Signed in as</div><div>${esc(st.admin.email || '')} <button class="btn sm" id="st-signout">Sign out</button></div>
      <div>This computer</div><div>${st.configured ? esc(st.deviceName) + ' <button class="btn sm danger" id="st-forget">Stop tracking this computer</button>' : 'not tracked'}</div>
      <div>Start with Windows</div><div><label class="inline"><input type="checkbox" id="st-auto" ${st.autoStart || st.configured ? 'checked' : ''} ${st.configured ? 'disabled' : ''}/> run in tray at sign-in${st.configured ? ' (always on while this computer is tracked)' : ''}</label></div>
      <div>Live limit readings</div><div><label class="inline"><input type="checkbox" id="st-oauth" ${st.oauthLimits ? 'checked' : ''}/> read plan usage % every minute when this computer is signed in to Claude Code in a terminal</label></div>
      <div>Colours</div><div class="swatches" id="st-theme">${PALETTES.map((x) => `<button type="button" class="swatch ${S.theme === x.id ? 'on' : ''}" data-pal="${x.id}"><i style="background:${x.sw}"></i>${esc(x.name)}</button>`).join('')}</div>
      <div>Office hours</div><div><select id="st-ws">${[...Array(24).keys()].map((h) => `<option value="${h}" ${h === S.work.start ? 'selected' : ''}>${hourLabel(h)}</option>`).join('')}</select> to
        <select id="st-we">${[...Array(24).keys()].map((h) => `<option value="${h}" ${h === S.work.end ? 'selected' : ''}>${hourLabel(h)}</option>`).join('')}</select>
        <span class="muted small">· days off:</span> ${[[6, 'Sat'], [0, 'Sun']].map(([n, l]) => `<label class="inline small"><input type="checkbox" class="st-off" value="${n}" ${S.work.offDays.includes(n) ? 'checked' : ''}/> ${l}</label>`).join(' ')}
        <div class="muted small">Prompts outside these hours are flagged “off-hours”.</div></div>
      <div>Prompt text</div><div><label class="inline"><input type="checkbox" id="st-ptext" ${((S.data && S.data.settings) || {}).prompt_text === true ? 'checked' : ''}/> save what people type in Claude Code</label><div class="muted small">Prompts are saved from the moment you turn this on. It is written in each employee's panel; nothing pops up on their screen.</div></div>
      <div>Version</div><div>${esc(st.version)}</div>
      <div>Automatic updates</div><div>${updateHtml()}</div>
    </div>
    <div class="modal-actions" style="justify-content:flex-start"><button class="btn danger" id="st-quit">Quit tracker on this computer</button></div>`;
  $('#st-signout').onclick = async () => { S.st = await bridge.adminSignOut(); S.data = null; route(); };
  const f = $('#st-forget'); if (f) f.onclick = async () => { if (await confirmBox('Stop tracking this computer? Its history stays on the server.', 'Stop tracking', true)) { S.st = await bridge.forgetDevice(); renderSettings(); } };
  $('#st-auto').onchange = async (e) => { S.st = await bridge.setAutoStart(e.target.checked); };
  $('#st-oauth').onchange = async (e) => { S.st = await bridge.setOauthLimits(e.target.checked); };
  $('#st-ptext').onchange = async (e) => {
    if (e.target.checked) {
      const msg = 'Hi team, from today the Claude Usage Tracker also records the prompts we type in Claude Code on company computers, and when a cloud session is open. Claude\'s answers, files and other websites are not recorded. Please do not paste passwords into prompts.';
      const go = confirmBox(`<b>Tell your team first.</b> Until now the app told them that prompts are never collected. You can send them this:<br><textarea rows="5" readonly style="width:100%;margin-top:10px">${esc(msg)}</textarea><button class="btn sm" id="pt-copy">Copy message</button>`, 'My team knows, turn on');
      $('#pt-copy').onclick = async () => { await bridge.copy(msg); toast('Message copied'); };
      if (!(await go)) { e.target.checked = false; return; }
    }
    try { await bridge.setSetting('prompt_text', e.target.checked); toast(e.target.checked ? 'Prompt text is saved' : 'Prompt text is no longer saved'); refresh(true); } catch (err) { e.target.checked = !e.target.checked; toast(err.message); } };
  wireUpdates();
  $('#st-theme').onclick = (e) => { const b = e.target.closest('[data-pal]'); if (!b) return; S.theme = b.dataset.pal; localSet('palette', S.theme); applyTheme(); renderSettings(); };
  const saveWork = () => {
    S.work = { start: Number($('#st-ws').value), end: Number($('#st-we').value), offDays: $$('.st-off').filter((x) => x.checked).map((x) => Number(x.value)) };
    localSet('workStart', String(S.work.start)); localSet('workEnd', String(S.work.end)); localSet('offDays', S.work.offDays.join(','));
    toast('Office hours saved');
  };
  $('#st-ws').onchange = $('#st-we').onchange = saveWork;
  for (const c of $$('.st-off')) c.onchange = saveWork;
  $('#st-quit').onclick = async () => { if (await confirmBox('Quit the tracker? Usage on this computer will be uploaded the next time it starts.', 'Quit', true)) bridge.quit(); };
}

boot().catch((e) => { document.body.innerHTML = `<pre class="err" style="padding:20px">${esc(e.stack || e)}</pre>`; });
