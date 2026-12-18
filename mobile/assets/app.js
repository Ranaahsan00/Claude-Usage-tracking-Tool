'use strict';
// Claude Usage Admin (Android): approve join requests and glance at the team.
// Talks to the same Supabase functions as the desktop dashboard.

const $ = (id) => document.getElementById(id);
const CFG = window.CUT_CONFIG || {};

// ---- storage: Android SharedPreferences when inside the app (the background
// checker reads the same session), localStorage in a normal browser
const store = window.Android
  ? { get: (k) => window.Android.get(k), set: (k, v) => window.Android.set(k, v), del: (k) => window.Android.remove(k) }
  : { get: (k) => localStorage.getItem('cua.' + k), set: (k, v) => localStorage.setItem('cua.' + k, v), del: (k) => localStorage.removeItem('cua.' + k) };

let S = loadSession();      // {url, key, access_token, refresh_token, expires_at, email}
let tab = 'requests';
let busy = false;
let timer = null;

function loadSession() { try { return JSON.parse(store.get('session') || 'null'); } catch { return null; } }
function saveSession() { if (S) store.set('session', JSON.stringify(S)); else store.del('session'); }
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const baseUrl = (u) => { let x = String(u || '').trim().replace(/\/+$/, ''); if (x && !/^https?:\/\//i.test(x)) x = 'https://' + x; return x; };

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3200);
}
function ago(ts) {
  const s = Math.max(0, (Date.now() - Date.parse(ts)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}
const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const osName = (p) => (/^darwin/.test(p || '') ? 'macOS' : /^win/.test(p || '') ? 'Windows' : /^linux/.test(p || '') ? 'Linux' : p || '');

// ---- Supabase: auth + rpc -------------------------------------------------------
async function call(url, { key, bearer, body }) {
  const h = { 'Content-Type': 'application/json', apikey: key };
  if (bearer) h.Authorization = 'Bearer ' + bearer;
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
  } catch {
    throw Object.assign(new Error('No connection to the server. Check your internet.'), { net: true });
  }
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* not json */ }
  if (!r.ok) throw Object.assign(new Error((j && (j.message || j.error_description || j.msg || j.error)) || 'HTTP ' + r.status), { status: r.status });
  return j;
}
function takeTokens(j, extra) {
  S = { ...(S || {}), ...extra, access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000 };
  if (j.user && j.user.email) S.email = j.user.email;
  saveSession();
}
async function refresh() {
  // the background checker may have refreshed meanwhile: use the newest saved tokens
  const saved = loadSession(); if (saved && saved.refresh_token) S = saved;
  const j = await call(S.url + '/auth/v1/token?grant_type=refresh_token', { key: S.key, body: { refresh_token: S.refresh_token } });
  takeTokens(j);
}
async function rpc(fn, args) {
  if (!S) throw new Error('Not signed in');
  const saved = loadSession(); if (saved && saved.expires_at > S.expires_at) S = saved;
  if (Date.now() > S.expires_at - 60e3) await refresh();
  try {
    return await call(S.url + '/rest/v1/rpc/' + fn, { key: S.key, bearer: S.access_token, body: args });
  } catch (e) {
    if (e.status !== 401) throw e;
    await refresh();
    return call(S.url + '/rest/v1/rpc/' + fn, { key: S.key, bearer: S.access_token, body: args });
  }
}
function sessionLost(e) {
  if (e && (e.status === 400 || e.status === 401) && /refresh|token|jwt|session/i.test(e.message)) {
    S = null; saveSession(); show(); toast('Please sign in again'); return true;
  }
  return false;
}

// ---- views ----------------------------------------------------------------------
function show() {
  const signedIn = !!(S && S.refresh_token);
  $('v-login').classList.toggle('hidden', signedIn);
  $('tabs').classList.toggle('hidden', !signedIn);
  $('refresh').classList.toggle('hidden', !signedIn);
  for (const t of ['requests', 'team', 'more']) $('v-' + t).classList.toggle('hidden', !signedIn || tab !== t);
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $('who').textContent = signedIn ? S.email || 'Signed in' : 'Approve your team from your phone';
  if (!signedIn) {
    $('srv-url').value = (S && S.url) || CFG.serverUrl || '';
    $('srv-key').value = (S && S.key) || CFG.publicKey || '';
    $('srv-box').open = !CFG.serverUrl;
    return;
  }
  $('acct-line').textContent = 'Signed in as ' + (S.email || '') + ' · ' + S.url.replace(/^https?:\/\//, '');
  load();
}

async function load(quiet) {
  if (!S || busy) return;
  busy = true;
  $('refresh').innerHTML = '<span class="spin"></span>';
  try {
    if (tab === 'team') await loadTeam(); else await loadRequests();
  } catch (e) {
    if (!sessionLost(e) && !quiet) toast(e.message);
  } finally {
    busy = false; $('refresh').textContent = '↻';
  }
}

// ---- join requests ----------------------------------------------------------------
async function loadRequests() {
  const r = await rpc('admin_requests', {});
  $('join-open').checked = r.join_open !== false;
  const list = r.requests || [];
  const pending = list.filter((x) => x.status === 'pending');
  const done = list.filter((x) => x.status !== 'pending');
  setBadge(pending.length);
  if (window.Android && window.Android.seen) window.Android.seen(pending.map((x) => x.id).join(','));
  // don't redraw while the owner is fixing a name
  const editing = document.activeElement && document.activeElement.classList.contains('name');
  if (!editing) $('pending').innerHTML = pending.length ? pending.map((x) => `
    <div class="card req" data-id="${esc(x.id)}">
      <div class="av">${esc(initials(x.name))}</div>
      <div>
        <input class="name" type="text" value="${esc(x.name)}" aria-label="Name" />
        <div class="muted">${esc([x.hostname, x.os_user, osName(x.platform)].filter(Boolean).join(' · '))}</div>
        <div class="muted">asked ${esc(ago(x.created_at))}${x.note ? ' · ' + esc(x.note) : ''}</div>
        <div class="acts">
          <button class="btn primary" data-act="approve">Approve</button>
          <button class="btn danger" data-act="reject">Reject</button>
        </div>
      </div>
    </div>`).join('')
    : `<div class="card empty"><b>✓</b>No one is waiting.<br><span class="muted">New requests show up here and as a notification.</span></div>`;
  $('recent-card').classList.toggle('hidden', !done.length);
  $('recent').innerHTML = done.map((x) => `
    <div class="list-row"><div class="grow"><b>${esc(x.name)}</b><span class="muted">${esc(osName(x.platform))} · ${esc(ago(x.decided_at || x.created_at))}</span></div>
    <span class="pill ${x.status === 'approved' ? 'good' : 'bad'}">${esc(x.status)}</span></div>`).join('');
}
function setBadge(n) { const b = $('badge'); b.textContent = n; b.classList.toggle('hidden', !n); }

$('pending').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-act]'); if (!btn) return;
  const card = btn.closest('.req'), id = card.dataset.id, name = card.querySelector('.name').value.trim();
  const approve = btn.dataset.act === 'approve';
  if (!approve && !confirm('Reject the request from ' + (name || 'this laptop') + '?')) return;
  card.querySelectorAll('button').forEach((b) => (b.disabled = true));
  btn.innerHTML = '<span class="spin"></span>';
  try {
    await rpc('admin_decide_request', { p_id: id, p_approve: approve, p_name: approve ? name || null : null });
    toast(approve ? `${name} approved. The laptop connects within 10 seconds.` : `${name} rejected.`);
  } catch (e) {
    if (!sessionLost(e)) toast(e.message);
  }
  busy = false; load(true);
});

$('join-open').addEventListener('change', async (ev) => {
  const on = ev.target.checked;
  try { await rpc('admin_set_join_open', { p_open: on }); toast(on ? 'New join requests are allowed' : 'New join requests are closed'); }
  catch (e) { ev.target.checked = !on; if (!sessionLost(e)) toast(e.message); }
});

// ---- team status ------------------------------------------------------------------
async function loadTeam() {
  const now = Date.now();
  const o = await rpc('admin_overview', {
    p_from: new Date(now - 3600e3).toISOString(), p_to: new Date(now + 60e3).toISOString(),
    p_account: null, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  });
  const emailOf = {};
  for (const a of o.accounts || []) emailOf[a.account_uuid] = a.email || a.display_name;
  // newest weekly reading per Claude account
  const best = {};
  for (const l of o.limits || []) {
    const sd = l.buckets && l.buckets.seven_day; if (!sd || typeof sd.pct !== 'number') continue;
    const cur = best[l.org_uuid];
    if (!cur || Date.parse(l.captured_at) > Date.parse(cur.captured_at)) best[l.org_uuid] = l;
  }
  const limits = Object.values(best).filter((l) => l.email);
  $('limits').innerHTML = limits.map((l) => {
    const p = Math.round(l.buckets.seven_day.pct), fh = l.buckets.five_hour && l.buckets.five_hour.pct;
    const reset = l.buckets.seven_day.resets_at ? new Date(l.buckets.seven_day.resets_at) : null;
    return `<div class="card">
      <div class="muted">Weekly limit · ${esc(l.email)}</div>
      <div class="lim-top"><b>${p}%</b><span class="muted">used${typeof fh === 'number' ? ' · 5-hour ' + Math.round(fh) + '%' : ''}</span></div>
      <div class="bar"><i class="${p >= 80 ? 'hot' : ''}" style="width:${Math.min(100, p)}%"></i></div>
      <div class="muted">${reset ? 'resets ' + esc(reset.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })) + ' · ' : ''}${l.source === 'oauth' ? 'live' : 'from Claude desktop'} · ${esc(ago(l.captured_at))}</div>
    </div>`;
  }).join('') || '<div class="card muted">No limit readings yet.</div>';
  const devs = (o.devices || []).filter((d) => !d.revoked_at).sort((a, b) => (b.online - a.online) || String(a.name).localeCompare(b.name));
  const online = devs.filter((d) => d.online).length;
  $('devices').innerHTML = `<div class="muted" style="margin-bottom:6px">${online} of ${devs.length} online</div>` + devs.map((d) => `
    <div class="list-row"><span class="dot ${d.online ? 'on' : ''}"></span>
      <div class="grow"><b>${esc(d.name)}</b><span class="muted">${esc(emailOf[d.account_uuid] || '—')} · ${d.online ? 'online' : d.last_seen_at ? 'seen ' + esc(ago(d.last_seen_at)) : 'never seen'}</span></div>
    </div>`).join('');
}

// ---- sign in / out ----------------------------------------------------------------
$('login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const url = baseUrl($('srv-url').value || CFG.serverUrl), key = ($('srv-key').value || CFG.publicKey || '').trim();
  const err = $('login-err'); err.classList.add('hidden');
  if (!url || !key) { $('srv-box').open = true; err.textContent = 'Enter the Supabase project URL and publishable key.'; err.classList.remove('hidden'); return; }
  const btn = $('login-btn'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Signing in…';
  try {
    const j = await call(url + '/auth/v1/token?grant_type=password', { key, body: { email: $('email').value.trim(), password: $('password').value } });
    S = null; takeTokens(j, { url, key, email: $('email').value.trim() });
    try { await rpc('admin_whoami', {}); }
    catch (e) { S = null; saveSession(); throw new Error(/not authorized/i.test(e.message) ? 'This account is not an admin of the dashboard.' : e.message); }
    $('password').value = '';
    tab = 'requests'; show();
  } catch (e) {
    err.textContent = /invalid login/i.test(e.message) ? 'Wrong email or password.' : e.message;
    err.classList.remove('hidden');
  } finally { btn.disabled = false; btn.textContent = 'Sign in'; }
});
$('logout').addEventListener('click', async () => {
  if (!confirm('Sign out on this phone?')) return;
  try { await call(S.url + '/auth/v1/logout', { key: S.key, bearer: S.access_token }); } catch { /* ignore */ }
  S = null; saveSession(); show();
});

document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; show(); }));
$('refresh').addEventListener('click', () => load());

// refresh while the app is on screen
function startTimer() { clearInterval(timer); timer = setInterval(() => { if (!document.hidden && tab !== 'more') load(true); }, 10000); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(true); });
window.onAppResume = () => { S = loadSession() || S; load(true); };

show();
startTimer();
