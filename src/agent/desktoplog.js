'use strict';
// Finds out when a CLOUD session was open in the Claude desktop app on this laptop.
//
// Cloud sessions run on Anthropic's servers and leave no transcript here, but the
// desktop app notes in its own log file which session is in front of the user:
//   2026-12-09 10:03:52 [info] [CCD] LocalSessions.setFocusedSession: sessionId=session_01…
// Only those lines are used (session id + time) and the organisation id next to them.
// Nothing else of the log is kept or uploaded.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const GAP_MS = 15 * 60 * 1000;     // no log line for this long: the app was closed or the laptop slept
const MIN_MS = 5 * 1000;           // clicking past a session is not using it
const CHUNK = 4 * 1024 * 1024;
const HISTORY_DAYS = 30;

const FOCUS = 'LocalSessions.setFocusedSession: sessionId=';
const RE_ORG = /lookup orgId=([0-9a-f-]{36})/;

function logDirs() {
  const home = os.homedir(), c = [];
  if (process.env.CUT_CLAUDE_LOGS) return [process.env.CUT_CLAUDE_LOGS];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    c.push(path.join(local, 'Claude', 'Logs'), path.join(roaming, 'Claude', 'logs'));
    try {
      for (const d of fs.readdirSync(path.join(local, 'Packages'))) {
        if (/^Claude_/i.test(d)) c.push(path.join(local, 'Packages', d, 'LocalCache', 'Local', 'Claude', 'Logs'), path.join(local, 'Packages', d, 'LocalCache', 'Roaming', 'Claude', 'logs'));
      }
    } catch { /* no store apps */ }
  } else if (process.platform === 'darwin') c.push(path.join(home, 'Library', 'Logs', 'Claude'));
  else c.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude', 'logs'));
  // the store app shows the same folder under two paths
  const seen = new Set(), out = [];
  for (const d of c) {
    try { const f = path.join(d, 'main.log'), st = fs.statSync(f), k = st.ino ? st.dev + ':' + st.ino : f; if (!seen.has(k)) { seen.add(k); out.push(d); } } catch { /* not there */ }
  }
  return out;
}

function lineTime(l) {   // "YYYY-MM-DD HH:MM:SS" in local time
  if (l.charCodeAt(4) !== 45 || l.charCodeAt(10) !== 32 || l.charCodeAt(13) !== 58) return 0;
  const t = new Date(+l.slice(0, 4), +l.slice(5, 7) - 1, +l.slice(8, 10), +l.slice(11, 13), +l.slice(14, 16), +l.slice(17, 19)).getTime();
  return t > 0 ? t : 0;
}
const spanId = (s, from) => crypto.createHash('sha1').update(s + '|' + from).digest('hex').slice(0, 24);

class DesktopLog {
  // state: { dirs: { [dir]: { fp, off, cur, last, org } } }
  constructor(state) { this.s = state; this.s.dirs = this.s.dirs || {}; }

  _firstLine(file) {
    let fd;
    try {
      fd = fs.openSync(file, 'r'); const b = Buffer.alloc(200); const n = fs.readSync(fd, b, 0, 200, 0);
      return n < 40 ? null : crypto.createHash('sha1').update(b.subarray(0, n)).digest('hex').slice(0, 16);
    } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
  }

  _close(d, to, out) {
    const c = d.cur; d.cur = null;
    if (c && to - c.from >= MIN_MS) out.push({ id: spanId(c.s, c.from), s: c.s, org: c.org || d.org || null, k: 'cloud', from: c.from, to });
  }

  _read(file, off, d, out, since) {
    let fd, size;
    try { size = fs.statSync(file).size; fd = fs.openSync(file, 'r'); } catch { return off; }
    try {
      let carry = '';
      let pos = off;
      while (pos < size) {
        const b = Buffer.allocUnsafe(Math.min(CHUNK, size - pos));
        const n = fs.readSync(fd, b, 0, b.length, pos);
        if (!n) break;
        pos += n;
        // latin1 keeps byte offsets exact; the parts we use are plain ASCII
        const txt = carry + b.toString('latin1', 0, n);
        let i = 0;
        for (let nl = txt.indexOf('\n'); nl >= 0; nl = txt.indexOf('\n', i)) { this._line(txt.slice(i, nl), d, out, since); i = nl + 1; }
        carry = txt.slice(i);
      }
      return pos - carry.length;
    } finally { fs.closeSync(fd); }
  }

  _line(l, d, out, since) {
    if (l.length < 24) return;
    const t = lineTime(l);
    if (!t) return;
    if (d.cur && t - d.last > GAP_MS) this._close(d, d.last, out);
    if (t >= d.last) d.last = t;
    const f = l.indexOf(FOCUS);
    if (f > 0) {
      const id = l.slice(f + FOCUS.length).trim().split(/[\s,]/)[0];
      if (d.cur && d.cur.s === id) return;
      this._close(d, t, out);
      if (/^(session_|cse_)[A-Za-z0-9]{8,}$/.test(id) && t >= since) d.cur = { s: id, from: t, org: d.org };
      return;
    }
    if (l.includes('lookup orgId=')) { const m = l.match(RE_ORG); if (m) { d.org = m[1]; if (d.cur && !d.cur.org) d.cur.org = m[1]; } }
  }

  // idleMs: how long nobody touched mouse or keyboard. Returns finished and still-open spans.
  scan(idleMs = 0) {
    const out = [], now = Date.now(), since = now - HISTORY_DAYS * 864e5;
    for (const dir of logDirs()) {
      let d = this.s.dirs[dir];
      const main = path.join(dir, 'main.log');
      const fp = this._firstLine(main);
      if (!fp) continue;
      if (!d) {
        d = this.s.dirs[dir] = { fp: null, off: 0, cur: null, last: 0, org: null };
        let old = [];
        try { old = fs.readdirSync(dir).filter((f) => /^main\d+\.log$/.test(f)).map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).filter((x) => x.m > since).sort((a, b) => a.m - b.m); } catch { /* ignore */ }
        for (const x of old) this._read(path.join(dir, x.f), 0, d, out, since);
      } else if (d.fp && d.fp !== fp) {          // the log was rotated: finish the old file first
        const prev = path.join(dir, 'main1.log');
        if (this._firstLine(prev) === d.fp) this._read(prev, d.off, d, out, since);
        d.off = 0;
      }
      d.fp = fp;
      let size = 0; try { size = fs.statSync(main).size; } catch { continue; }
      if (size < d.off) d.off = 0;
      if (size > d.off) d.off = this._read(main, d.off, d, out, since);
      if (d.cur) {
        const end = Math.max(d.cur.from, Math.min(now - (idleMs > 5 * 60e3 ? idleMs : 0), d.last + GAP_MS));
        if (end - d.cur.from >= MIN_MS) out.push({ id: spanId(d.cur.s, d.cur.from), s: d.cur.s, org: d.cur.org || d.org || null, k: 'cloud', from: d.cur.from, to: end, open: true });
        if (idleMs > 5 * 60e3) { d.away = { s: d.cur.s, org: d.cur.org }; d.cur = null; }        // the person left: stop counting
      } else if (d.away && idleMs < 60e3) {
        d.cur = { s: d.away.s, org: d.away.org, from: now }; d.away = null; d.last = Math.max(d.last, now);   // and came back to it
      }
    }
    return out;
  }
}

module.exports = { DesktopLog, logDirs, lineTime };
