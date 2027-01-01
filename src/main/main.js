'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, safeStorage, utilityProcess, shell, clipboard, net, powerMonitor, desktopCapturer } = require('electron');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { AdminClient, testDevice, baseUrl, anonRpc } = require('./api');
const { DEV } = require('../shared/signed');
const guard = require('./guard');
const updater = require('./updater');
const VERSION = require('../../package.json').version;   // may be newer than the installed program (automatic update)

const ROOT = path.join(__dirname, '..', '..');
const ICON = path.join(ROOT, 'build', 'icon.png');
const TRAY_ICON = path.join(ROOT, 'build', 'tray.png');
const TRAY_ICON_MAC = path.join(ROOT, 'build', 'trayTemplate.png');   // black glyph, macOS tints it for the menu bar
const IS_MAC = process.platform === 'darwin';
const PUBLISHER = 'Wixpa Products';
const START_HIDDEN = process.argv.includes('--hidden');

let win = null;
let tray = null;
let agent = null;
let agentStatus = null;
let admin = null;
let quitting = false;
const STARTED = Date.now();
let config = {};
let guardState = { autostart: null, watchdog: null, backup: null, checked_at: null };

// ---------------- config (secrets encrypted with OS keychain/DPAPI) -------
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');

async function enc(s) {
  if (!s) return null;
  if (await safeStorage.isAsyncEncryptionAvailable()) return 'enc:' + (await safeStorage.encryptStringAsync(s)).toString('base64');
  return 'raw:' + Buffer.from(s).toString('base64');
}
async function dec(s) {
  if (!s) return null;
  try {
    if (s.startsWith('enc:')) return (await safeStorage.decryptStringAsync(Buffer.from(s.slice(4), 'base64'))).result;
    if (s.startsWith('raw:')) return Buffer.from(s.slice(4), 'base64').toString();
  } catch { /* ignore */ }
  return null;
}
function loadConfig() {
  try { config = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch { config = {}; }
}
function saveConfig() {
  fs.mkdirSync(path.dirname(cfgPath()), { recursive: true });
  fs.writeFileSync(cfgPath(), JSON.stringify(config, null, 2));
}

// ---------------- setup codes -------------------------------------------
function makeSetupCode({ serverUrl, publicKey, token, name }) {
  const json = JSON.stringify({ u: serverUrl, k: publicKey, t: token, n: name });
  return 'CUT1.' + Buffer.from(json).toString('base64url');
}
function parseSetupCode(code) {
  const c = String(code || '').trim().replace(/\s+/g, '');
  if (!c.startsWith('CUT1.')) throw new Error('This is not a Claude Usage Tracker setup code');
  const j = JSON.parse(Buffer.from(c.slice(5), 'base64url').toString());
  if (!j.u || !j.k || !j.t) throw new Error('Setup code is incomplete');
  return { serverUrl: baseUrl(j.u), publicKey: j.k, token: j.t, name: j.n || '' };
}

// ---------------- team (server the employees join) -------------------------
// Comes from team.json shipped next to the app (the owner's server URL + public key)
// or from a "team code" the admin shares. Neither contains a secret.
function teamConfig() {
  if (config.team && config.team.u && config.team.k) return config.team;
  const files = [path.join(ROOT, 'build', 'team.json')];
  if (process.resourcesPath) files.unshift(path.join(process.resourcesPath, 'team.json'));
  for (const f of files) {
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (j.serverUrl && j.publicKey) return { u: baseUrl(j.serverUrl), k: j.publicKey, n: j.teamName || '' };
    } catch { /* not there */ }
  }
  return null;
}
function makeTeamCode(u, k, n) { return 'CUTTEAM.' + Buffer.from(JSON.stringify({ u, k, n: n || '' })).toString('base64url'); }
function parseTeamCode(code) {
  const c = String(code || '').trim().replace(/\s+/g, '');
  if (!c.startsWith('CUTTEAM.')) throw new Error('This is not a team code');
  const j = JSON.parse(Buffer.from(c.slice(8), 'base64url').toString());
  if (!j.u || !j.k) throw new Error('Team code is incomplete');
  return { u: baseUrl(j.u), k: j.k, n: j.n || '' };
}

let joinTimer = null;
async function pollJoin() {
  const j = config.join;
  if (!j || j.status !== 'pending') return;
  const secret = await dec(j.secret);
  if (!secret) return;
  let r;
  try { r = await anonRpc(j.u, j.k, 'device_request_status', { p_secret: secret }); } catch { return; /* offline: try again later */ }
  if (r.status === 'approved') {
    try {
      await applyDevice({ serverUrl: j.u, publicKey: j.k, token: secret, name: r.name || j.name });
      delete config.join; saveConfig();
      notifyState();
    } catch { /* retried on the next poll */ }
  } else if (r.status !== 'pending' && r.status !== j.status) {
    j.status = r.status; saveConfig(); notifyState();
  }
}
function startJoinPolling() {
  if (joinTimer) clearInterval(joinTimer);
  joinTimer = setInterval(pollJoin, 8000);
  pollJoin();
}
function notifyState() {
  if (win && !win.isDestroyed()) win.webContents.send('state-changed');
  updateTray();
}

// ---------------- background agent ---------------------------------------
async function startAgent() {
  const token = await dec(config.deviceToken);
  if (!config.serverUrl || !config.publicKey || !token) return;
  if (!agent) {
    const proc = utilityProcess.fork(path.join(ROOT, 'src', 'agent', 'worker.js'), [], { serviceName: 'Claude Usage Agent' });
    agent = proc;
    // a worker that was replaced (new setup code) must not report or restart anything
    proc.on('message', (m) => {
      if (proc !== agent) return;
      if (m && m.type === 'status') {
        agentStatus = m.status;
        updater.health(m.status);
        updateTray();
        if (win && !win.isDestroyed()) win.webContents.send('agent-status', agentStatus);
      }
    });
    proc.on('exit', () => { if (proc !== agent) return; agent = null; if (!quitting) setTimeout(startAgent, 5000); });
  }
  agent.postMessage({
    type: 'config',
    config: {
      serverUrl: config.serverUrl, publicKey: config.publicKey, token,
      dataDir: path.join(app.getPath('userData'), 'agent'), oauthLimits: config.oauthLimits !== false,
      guard: guardState,
    },
  });
}

function syncNow() { if (agent) agent.postMessage({ type: 'sync-now' }); }

// ---------------- keep tracking on the record --------------------------------
async function runGuard() {
  if (!config.deviceToken) return;
  try {
    guardState.watchdog = await guard.ensureWatchdog();
    guardState.autostart = guard.ensureAutoStart();
    if (!(await guard.hasBackup())) {
      const token = await dec(config.deviceToken);
      if (token) await guard.saveBackup({ serverUrl: config.serverUrl, publicKey: config.publicKey, token, name: config.deviceName || '' });
    }
    guardState.backup = await guard.hasBackup();
  } catch (e) {
    guardState.error = String(e.message || e).slice(0, 200);
  }
  guardState.checked_at = Date.now();
  if (agent) agent.postMessage({ type: 'guard', guard: guardState });
}

// If the settings folder was deleted, reconnect from the encrypted backup.
async function restoreFromBackup() {
  if (config.deviceToken) return false;
  const b = await guard.loadBackup();
  if (!b) return false;
  config.serverUrl = baseUrl(b.serverUrl);
  config.publicKey = b.publicKey;
  config.deviceToken = await enc(b.token);
  config.deviceName = b.name || '';
  config.restoredAt = new Date().toISOString();
  saveConfig();
  return true;
}

// Sync immediately when the laptop comes back online / wakes up.
function watchConnectivity() {
  let online = net.isOnline();
  setInterval(() => {
    const now = net.isOnline();
    if (now && !online) syncNow();
    online = now;
  }, 3000);
  for (const ev of ['resume', 'unlock-screen', 'user-did-become-active']) {
    try { powerMonitor.on(ev, () => setTimeout(syncNow, 2000)); } catch { /* not on this OS */ }
  }
}

// Is somebody at this computer, and is claude.ai in front in a browser? Only yes/no
// leaves this function: window titles are looked at here and forgotten.
const BROWSER = /(?:^|[\s|\u2013\u2014-])Claude(?: Code)?(?: and \d+ more pages?)?\s+[-\u2013\u2014]\s+(?:Google Chrome|Mozilla Firefox|Brave|Opera|Vivaldi|Chromium|(?:[^-\u2013\u2014]{1,30}\s+[-\u2013\u2014]\s+)?Microsoft\W*Edge)\s*$/i;
const isClaudeTab = (t) => BROWSER.test(t) && !/\bsearch\b/i.test(t);
function watchPresence() {
  let running = false;
  setInterval(async () => {
    if (!agent || running) return;
    running = true;
    try {
      const idleMs = powerMonitor.getSystemIdleTime() * 1000;
      let web = false;
      if (process.platform === 'win32' && idleMs < 60e3) {
        const w = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
        web = !!(w[0] && isClaudeTab(w[0].name || ''));   // the first one is the window in front
      }
      if (agent) agent.postMessage({ type: 'presence', idleMs, web });
    } catch { /* try again */ } finally { running = false; }
  }, 20e3);
}

function stopAgent() {
  if (agent) { try { agent.kill(); } catch { /* ignore */ } agent = null; }
}

// ---------------- admin -----------------------------------------------------
async function restoreAdmin() {
  const sess = await dec(config.adminSession);
  if (!config.adminServerUrl || !config.adminPublicKey || !sess) return;
  try {
    admin = new AdminClient({ serverUrl: config.adminServerUrl, publicKey: config.adminPublicKey, session: JSON.parse(sess) });
    admin.onSession = persistAdminSession;
  } catch { admin = null; }
}
async function persistAdminSession(s) {
  config.adminSession = await enc(JSON.stringify(s));
  saveConfig();
}

// ---------------- window / tray ------------------------------------------
function isEmployeeMode() { return !admin && !!config.deviceToken; }
// the admin deleted or revoked this laptop: its old code is dead, so a new code may be pasted
function isDisconnected() { return !!(agentStatus && agentStatus.revoked); }

// macOS: a Dock icon only while the window is open; otherwise just the menu-bar icon
function syncDock() {
  if (!IS_MAC || !app.dock) return;
  if (win && !win.isDestroyed() && win.isVisible()) app.dock.show(); else app.dock.hide();
}
function buildAppMenu() {
  if (!IS_MAC) return;
  const appItems = [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }];
  if (!isEmployeeMode()) appItems.push({ type: 'separator' }, { label: 'Quit Claude Usage Tracker', accelerator: 'Cmd+Q', click: () => { quitting = true; app.quit(); } });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: appItems },
    { role: 'editMenu' },
    { label: 'Window', submenu: [{ label: 'Close', accelerator: 'Cmd+W', click: () => { if (win) win.close(); } }, { role: 'minimize' }] },
  ]));
}

function createWindow(show = true) {
  if (win && !win.isDestroyed()) { if (show) { win.show(); win.focus(); } syncDock(); return; }
  win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 980, minHeight: 640, show: false,
    title: 'Claude Usage Tracker', icon: ICON, backgroundColor: '#f7f5f2', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (!IS_MAC) win.removeMenu();
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (show) win.show(); syncDock(); });
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); syncDock(); }
  });
  win.on('show', syncDock);
  // never block Windows shutdown / sign-out
  win.on('query-session-end', () => { quitting = true; });
  win.on('session-end', () => { quitting = true; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function fmtAgo(ts) {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return s + 's ago';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  return Math.round(s / 3600) + 'h ago';
}

function updateTray() {
  if (!tray) return;
  const st = agentStatus;
  let tip = 'Claude Usage Tracker';
  if (config.deviceName) tip += ' — ' + config.deviceName;
  if (st) tip += st.last_error ? '\nSync problem: ' + st.last_error.slice(0, 60) : '\nSynced ' + fmtAgo(st.last_sync_at);
  tray.setToolTip(tip);
  const items = [
    { label: admin ? 'Open dashboard' : 'Open status', click: () => createWindow(true) },
    { label: 'Sync now', enabled: !!agent, click: () => agent && agent.postMessage({ type: 'sync-now' }) },
  ];
  if (!isEmployeeMode()) items.push({ type: 'separator' }, { label: 'Quit', click: () => { quitting = true; app.quit(); } });
  tray.setContextMenu(Menu.buildFromTemplate(items));
  buildAppMenu();
}

function createTray() {
  let img;
  if (IS_MAC && fs.existsSync(TRAY_ICON_MAC)) { img = nativeImage.createFromPath(TRAY_ICON_MAC); img.setTemplateImage(true); }
  else img = nativeImage.createFromPath(TRAY_ICON).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  if (!IS_MAC) tray.on('click', () => createWindow(true));   // on macOS a click opens the menu
  updateTray();
}

// ---------------- IPC --------------------------------------------------------
function publicState() {
  return {
    configured: !!config.deviceToken,
    deviceName: config.deviceName || null,
    serverUrl: config.serverUrl || config.adminServerUrl || null,
    admin: admin ? { email: admin.session && admin.session.email, serverUrl: admin.url } : null,
    agent: agentStatus,
    oauthLimits: config.oauthLimits !== false,
    version: VERSION,
    update: updater.status(),
  };
}

function handle(name, fn) {
  ipcMain.handle(name, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }
  });
}

function requireAdmin() {
  if (!admin) throw new Error('Admin sign-in required');
  return admin;
}

async function applyDevice({ serverUrl, publicKey, token, name }) {
  await testDevice(serverUrl, publicKey, token); // throws if token is wrong/revoked
  config.serverUrl = baseUrl(serverUrl);
  config.publicKey = publicKey;
  config.deviceToken = await enc(token);
  config.deviceName = name || config.deviceName || '';
  saveConfig();
  await guard.saveBackup({ serverUrl: config.serverUrl, publicKey, token, name: config.deviceName });
  stopAgent();
  // new code = new (or re-added) laptop on the server: upload the whole history again (the server ignores duplicates)
  try { fs.rmSync(path.join(app.getPath('userData'), 'agent', 'agent-state.json'), { force: true }); } catch { /* ignore */ }
  agentStatus = null;
  await startAgent();
  updateTray();
  runGuard();
}

function registerIpc() {
  handle('state', () => publicState());

  handle('apply-setup-code', async (code) => {
    if (isEmployeeMode() && !isDisconnected()) throw new Error('This laptop is already connected. Only the admin can change it.');
    const p = parseSetupCode(code);
    await applyDevice(p);
    return publicState();
  });

  // ---- self-join (employee side)
  handle('set-team-code', async (code) => {
    const t = parseTeamCode(code);
    await anonRpc(t.u, t.k, 'device_request_status', { p_secret: 'x'.repeat(64) }); // reachable + right key?
    config.team = t; saveConfig();
    return publicState();
  });
  handle('request-join', async (name) => {
    if (isEmployeeMode() && !isDisconnected()) throw new Error('This laptop is already connected.');
    const t = teamConfig();
    if (!t) throw new Error('Enter the team code from your admin first');
    const n = String(name || '').trim();
    if (n.length < 2) throw new Error('Please enter your full name');
    const secret = crypto.randomBytes(32).toString('hex');
    const os = require('os');
    let user = ''; try { user = os.userInfo().username; } catch { /* ignore */ }
    await anonRpc(t.u, t.k, 'device_request', {
      p_secret: secret, p_name: n,
      p_info: { hostname: os.hostname(), os_user: user, platform: process.platform + ' ' + os.release() },
    });
    config.join = { secret: await enc(secret), name: n, u: t.u, k: t.k, at: Date.now(), status: 'pending' };
    saveConfig();
    startJoinPolling();
    return publicState();
  });
  handle('cancel-join', () => { delete config.join; saveConfig(); return publicState(); });
  handle('check-join', async () => { await pollJoin(); return publicState(); });

  // ---- self-join (admin side)
  handle('requests', async () => requireAdmin().rpc('admin_requests'));
  handle('decide-request', async ({ id, approve, name }) => requireAdmin().rpc('admin_decide_request', { p_id: id, p_approve: !!approve, p_name: name || null }));
  handle('set-join-open', async (open) => requireAdmin().rpc('admin_set_join_open', { p_open: !!open }));
  handle('team-code', () => { const a = requireAdmin(); return makeTeamCode(a.url, a.key, ''); });

  handle('admin-sign-in', async ({ serverUrl, publicKey, email, password }) => {
    const c = new AdminClient({ serverUrl, publicKey });
    await c.signIn(String(email || '').trim(), password);
    await c.rpc('admin_whoami'); // must be listed in public.admins
    admin = c;
    admin.onSession = persistAdminSession;
    config.adminServerUrl = c.url;
    config.adminPublicKey = publicKey;
    await persistAdminSession(c.session);
    updateTray();
    return publicState();
  });

  handle('admin-sign-out', async () => {
    if (admin) await admin.signOut();
    admin = null;
    delete config.adminSession;
    saveConfig();
    updateTray();
    return publicState();
  });

  handle('overview', async (args) => {
    const q = { p_from: args.from, p_to: args.to, p_account: args.account || null, p_tz: args.tz || 'UTC' };
    try { return await requireAdmin().rpc('admin_overview', { ...q, p_plan_week: !!args.planWeek }); } catch (e) {
      if (!/admin_overview|p_plan_week/.test(e.message)) throw e;
      return { ...(await requireAdmin().rpc('admin_overview', q)), old_database: true };   // the new schema.sql was not run yet
    }
  });
  handle('prompts', async (a) => requireAdmin().rpc('admin_prompts', {
    p_from: a.from, p_to: a.to, p_device: a.device || null, p_account: a.account || null, p_q: a.q || null, p_before: a.before || null, p_limit: a.limit || 100,
  }));
  handle('set-setting', async ({ key, value }) => requireAdmin().rpc('admin_set_setting', { p_key: key, p_value: value }));
  handle('check-update', async () => updater.check());
  handle('install-update', () => { requireAdmin(); return updater.installNow(); });

  handle('session-detail', async (args) => requireAdmin().rpc('admin_session_detail', {
    p_session_id: String(args.id || ''), p_tz: args.tz || 'UTC',
  }));

  handle('create-device', async (name) => {
    const a = requireAdmin();
    const d = await a.rpc('admin_create_device', { p_name: name });
    return { ...d, code: makeSetupCode({ serverUrl: a.url, publicKey: a.key, token: d.token, name: d.name }) };
  });
  handle('rotate-device', async (id) => {
    const a = requireAdmin();
    const d = await a.rpc('admin_rotate_device', { p_id: id });
    return { ...d, code: makeSetupCode({ serverUrl: a.url, publicKey: a.key, token: d.token, name: d.name }) };
  });
  handle('update-device', async ({ id, name, revoked }) =>
    requireAdmin().rpc('admin_update_device', { p_id: id, p_name: name ?? null, p_revoked: revoked ?? null }));
  handle('delete-device', async (id) => requireAdmin().rpc('admin_delete_device', { p_id: id }));
  handle('delete-account', async (uuid) => requireAdmin().rpc('admin_delete_account', { p_account: String(uuid || '') }));

  handle('track-this-computer', async (name) => {
    const a = requireAdmin();
    const d = await a.rpc('admin_create_device', { p_name: name });
    await applyDevice({ serverUrl: a.url, publicKey: a.key, token: d.token, name: d.name });
    return publicState();
  });

  handle('sync-now', () => { syncNow(); return true; });
  handle('set-oauth-limits', (on) => { config.oauthLimits = !!on; saveConfig(); startAgent(); return publicState(); });
  handle('set-auto-start', (on) => {
    if (!on && config.deviceToken) throw new Error('Auto-start is always on while this computer is tracked');
    if (on) guard.ensureAutoStart(); else guard.disableAutoStart();
    return publicState();
  });
  handle('copy', (text) => { clipboard.writeText(String(text)); return true; });
  handle('quit', () => {
    if (isEmployeeMode()) throw new Error('Only the admin can quit the tracker');
    quitting = true; setTimeout(() => app.quit(), 50); return true;
  });
  handle('forget-device', async () => {
    requireAdmin();
    stopAgent();
    delete config.deviceToken; delete config.deviceName; delete config.serverUrl; delete config.publicKey;
    saveConfig(); updateTray();
    await guard.deleteBackup();
    await guard.removeUserWatchdog();
    guard.disableAutoStart();
    guardState = { autostart: false, watchdog: await guard.watchdogStatus(), backup: false, checked_at: Date.now() };
    return publicState();
  });
}

// ---------------- lifecycle ------------------------------------------------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // the watchdog relaunches with --hidden every 2 min: that must stay invisible
  app.on('second-instance', (_e, argv) => { if (!argv.includes('--hidden')) createWindow(true); else syncNow(); });
  app.whenReady().then(async () => {
    app.setAppUserModelId('com.claude-usage-tracker.app');
    if (IS_MAC) app.setAboutPanelOptions({ applicationName: 'Claude Usage Tracker', applicationVersion: VERSION, copyright: '© ' + new Date().getFullYear() + ' ' + PUBLISHER });
    loadConfig();
    await restoreFromBackup();
    await restoreAdmin();
    registerIpc();
    createTray();
    await startAgent();
    createWindow(!(START_HIDDEN && config.deviceToken));
    if (config.join && config.join.status === 'pending') startJoinPolling();
    watchConnectivity();
    watchPresence();
    updater.start({
      policy: () => agentStatus && agentStatus.policy, isOwner: () => !!admin, tracked: () => !!config.deviceToken,
      claudeAt: () => agentStatus && agentStatus.claude_at,
      windowOpen: () => !!(win && !win.isDestroyed() && win.isVisible()),
      beforeRestart: () => { quitting = true; stopAgent(); if (tray) tray.destroy(); },
    });
    runGuard();
    setInterval(runGuard, 10 * 60 * 1000);
  });
  app.on('before-quit', () => { quitting = true; stopAgent(); });
  app.on('window-all-closed', () => { /* keep running in tray */ });
  app.on('activate', () => createWindow(true));   // macOS: Dock icon / reopening the app
}
