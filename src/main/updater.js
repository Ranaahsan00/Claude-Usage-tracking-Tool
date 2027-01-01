'use strict';
// Automatic updates, carefully:
//  * only files signed with the owner's key are accepted (see shared/signed.js)
//  * every laptop takes a new version right away (the owner can set a waiting time,
//    pause it, or take a version back)
//  * installed as soon as Claude is not in use there, without admin rights; boot.js returns to the last
//    good version when a new one does not start properly
const { app, net, powerMonitor } = require('electron');
const fs = require('original-fs');
const path = require('path');
const { DEV, newer, open, sha256 } = require('../shared/signed');

const URL_BASE = (DEV && process.env.CUT_UPDATE_URL) || 'https://raw.githubusercontent.com/Ranaahsan00/Claude-Usage-tracking-Tool/updates/';
const EVERY = 5 * 60 * 1000;
const cut = global.CUT || { shell: app.getVersion(), version: app.getVersion(), updates: path.join(app.getPath('userData'), 'updates') };
const st = { version: cut.version, shell: cut.shell, latest: null, state: 'starting', checked_at: null, error: null };
let hooks = { policy: () => null, isOwner: () => false, tracked: () => true, claudeAt: () => null, windowOpen: () => false, beforeRestart: () => {} };
let ready = null, busy = false, readySince = 0;
const STARTED = Date.now(), SETTLED = DEV ? 5e3 : 90e3;

const p = (f) => path.join(cut.updates, f);
const read = (f) => { try { return JSON.parse(fs.readFileSync(p(f), 'utf8')); } catch { return null; } };
const write = (f, o) => { fs.mkdirSync(cut.updates, { recursive: true }); fs.writeFileSync(p(f) + '.tmp', JSON.stringify(o)); fs.renameSync(p(f) + '.tmp', p(f)); };

async function get(file) {
  const r = await net.fetch(URL_BASE + file + '?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store', signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error('update server HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
// may this laptop take version m now?
function allowed(m) {
  const pol = hooks.policy() || {};
  if (pol.blocked === m.version) return 'blocked';
  if (hooks.isOwner() || pol.approved === m.version) return 'yes';
  if (pol.paused) return 'paused';
  return Date.now() >= Date.parse(m.published_at) + (Number(pol.hold_hours ?? 0)) * 3600e3 ? 'yes' : 'waiting';
}
async function check() {
  if (busy) return st;
  busy = true;
  try {
    const signed = JSON.parse((await get('latest.json')).toString('utf8'));
    const m = open(signed);
    if (!m) throw new Error('the update is not signed by the owner - ignored');
    st.latest = m.version; st.published_at = m.published_at; st.notes = m.notes || ''; st.checked_at = Date.now(); st.error = null;
    if (!newer(m.version, cut.version)) st.state = 'current';
    else if (newer(m.min_shell || '0.0.0', cut.shell)) st.state = 'needs-installer';
    else if (((read('boot.json') || {}).bad || []).includes(m.version)) st.state = 'failed-here';
    else {
      const a = allowed(m);
      st.state = a === 'yes' ? 'ready' : a;
      if (a === 'yes' && !(ready && ready.version === m.version)) {
        let ok = false;
        try { ok = sha256(fs.readFileSync(p(m.file))) === m.sha256; } catch { /* not downloaded yet */ }
        if (!ok) {
          const b = await get(m.file);
          if (b.length !== m.size || sha256(b) !== m.sha256) throw new Error('the downloaded update is damaged - will try again');
          fs.mkdirSync(cut.updates, { recursive: true });
          fs.writeFileSync(p(m.file) + '.part', b); fs.renameSync(p(m.file) + '.part', p(m.file));
        }
        ready = { version: m.version, signed }; readySince = Date.now();
      }
    }
  } catch (e) { st.error = String(e.message || e).slice(0, 160); if (st.state === 'starting') st.state = 'unknown'; } finally { busy = false; }
  return st;
}
function restart() { hooks.beforeRestart(); app.relaunch({ args: process.argv.slice(1).filter((a) => !/^--(hidden|from-task)$/.test(a)).concat('--hidden') }); app.exit(0); }
function installNow() {
  if (!ready) return false;
  const old = read('active.json');
  if (old && old.version === cut.version) write('previous.json', old);      // what to return to
  write('active.json', { version: ready.version, signed: ready.signed });
  for (const f of fs.readdirSync(cut.updates)) if (f.endsWith('.asar') && f !== open(ready.signed).file && !f.includes(cut.version)) { try { fs.rmSync(p(f), { force: true }); } catch { /* in use */ } }
  restart(); return true;
}
// A quiet moment: nobody is looking at the tracker window and Claude has written
// nothing for 3 minutes. The restart takes seconds and loses nothing (transcripts are
// read again), this only keeps it out of the way. Whoever keeps Claude busy all day
// gets it 6 hours after the download anyway.
function isQuiet({ windowOpen, idleSec, claudeAt, readySince, now }) {
  if (windowOpen && idleSec <= 300) return false;
  if (!claudeAt || now - claudeAt > 3 * 60e3) return true;
  return now - readySince > 6 * 3600e3;
}
function quiet() {
  if (DEV) return true;
  let idleSec = 0; try { idleSec = powerMonitor.getSystemIdleTime(); } catch { idleSec = 1e9; }
  return isQuiet({ windowOpen: hooks.windowOpen(), idleSec, claudeAt: hooks.claudeAt(), readySince, now: Date.now() });
}

function start(h) {
  hooks = { ...hooks, ...h };
  setTimeout(check, DEV ? 4e3 : 45e3 + Math.random() * 60e3); setInterval(check, DEV ? 5e3 : EVERY);
  setInterval(() => {
    const pol = hooks.policy() || {};
    if (pol.blocked && pol.blocked === cut.version && cut.version !== cut.shell) {   // the owner took this version back
      const b = Object.assign({ bad: [] }, read('boot.json')); if (!b.bad.includes(cut.version)) b.bad.push(cut.version); write('boot.json', b); restart(); return;
    }
    if (!hooks.tracked() && Date.now() - STARTED > SETTLED) markGood();               // nothing to upload here: running is enough
    if (st.latest && ['waiting', 'paused'].includes(st.state)) check();              // the owner may have released it
    if (ready && quiet()) installNow();
  }, DEV ? 2e3 : 60e3);
}
// this version is good: forget the starts that boot.js counted
function markGood() { const b = read('boot.json'); if (b && b.version === cut.version && b.tries) { b.tries = 0; write('boot.json', b); } }
// The worker's report after each round. Good: it uploaded. Also good when it read the
// transcripts and only the outside world is in the way: the server has trouble or this
// laptop was removed, or there is no internet at all (our own look for updates fails too).
// Anything else may be this version's fault, so the start stays counted in boot.json.
function health(s) {
  if (Date.now() - STARTED < SETTLED || !s) return;
  if (s.last_sync_at || (s.last_scan_at && (s.revoked || s.outside === 'server' || (s.outside === 'net' && st.error)))) markGood();
}
module.exports = { start, check, installNow, health, isQuiet, status: () => ({ ...st, downloaded: !!ready }) };
