'use strict';
// Keeps tracking "on the record".
//
// Windows: auto-start at sign-in, a scheduled-task watchdog (machine-wide when
//          installed by the installer) and a DPAPI-encrypted backup of the setup.
// macOS:   a LaunchAgent that starts the app at login and every 2 minutes
//          (machine-wide in /Library/LaunchAgents when installed with the .pkg)
//          and a Keychain-encrypted backup of the setup.
// Linux:   an XDG autostart entry, a systemd user timer that restarts the app
//          (machine-wide in /etc when installed from the .deb) and an encrypted
//          backup (Secret Service / KWallet).
// Nothing here runs from `npm start` (dev mode).
const { app, safeStorage } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DEV } = require('../shared/signed');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_LIN = process.platform === 'linux';
// app.isPackaged looks at the program's file name, which is still "Electron" in the Mac zip
const PACKED = app.isPackaged || /\.asar/.test(__dirname);
const ACTIVE = () => (IS_WIN || IS_MAC || IS_LIN) && PACKED && !DEV;

// ---- Windows locations
const REG_KEY = 'HKCU\\Software\\ClaudeUsageTracker';
const WIN_BACKUP = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ClaudeUsageTracker', 'device.dat');
// ---- macOS locations
const MAC_LABEL = 'com.wixpa.claude-usage-tracker';
const MAC_SYS_PLIST = `/Library/LaunchAgents/${MAC_LABEL}.plist`;
const MAC_USER_PLIST = path.join(os.homedir(), 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`);
const MAC_BACKUP = path.join(os.homedir(), 'Library', 'Application Support', 'Wixpa', 'ClaudeUsageTracker', 'device.dat');
// ---- Linux locations
const LIN_NAME = 'claude-usage-tracker';
const LIN_AUTOSTART = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', `${LIN_NAME}.desktop`);
const LIN_SYS_AUTOSTART = `/etc/xdg/autostart/${LIN_NAME}.desktop`;
const LIN_UNIT_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user');
const LIN_SYS_TIMER = `/etc/systemd/user/${LIN_NAME}.timer`;
const LIN_BACKUP = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'wixpa', LIN_NAME, 'device.dat');
// an AppImage runs from a temporary mount: start the .AppImage file itself
const linExe = () => process.env.APPIMAGE || process.execPath;
const linArgs = () => (process.env.APPIMAGE ? ' --no-sandbox' : '');
const linDesktop = () => `[Desktop Entry]
Type=Application
Name=Claude Usage Tracker
Comment=Claude usage tracking by Wixpa Products
Exec="${linExe()}" --hidden${linArgs()}
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
`;
const linService = () => `[Unit]
Description=Claude Usage Tracker (Wixpa Products)
After=graphical-session.target

[Service]
Type=simple
ExecStart="${linExe()}" --hidden --from-task${linArgs()}
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
`;
const LIN_TIMER = `[Unit]
Description=Keeps Claude Usage Tracker running

[Timer]
OnStartupSec=45
OnUnitInactiveSec=120
Unit=${LIN_NAME}.service

[Install]
WantedBy=timers.target
`;
function writeIfChanged(f, text) {
  try { if (fs.readFileSync(f, 'utf8') === text) return false; } catch { /* new file */ }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  return true;
}

function run(file, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 60000, ...opts }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, out: String(stdout || '').trim(), err: String(stderr || '').trim() });
    });
  });
}
function ps(script, env = {}) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { ...process.env, ...env } });
}
function watchdogScript() {
  return PACKED ? path.join(process.resourcesPath, 'watchdog.ps1') : path.join(__dirname, '..', '..', 'build', 'watchdog.ps1');
}
const uid = () => (typeof process.getuid === 'function' ? process.getuid() : 0);

// the .app's executable (…/Claude Usage Tracker.app/Contents/MacOS/Claude Usage Tracker)
function macPlist(exe) {
  const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${MAC_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${x(exe)}</string><string>--hidden</string><string>--from-task</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>120</integer>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
`;
}

// ---------------- auto-start ----------------
function ensureAutoStart() {
  if (!PACKED || DEV) return false;
  if (IS_MAC) return fs.existsSync(MAC_SYS_PLIST) || fs.existsSync(MAC_USER_PLIST); // the LaunchAgent has RunAtLoad
  if (IS_LIN) {
    if (fs.existsSync(LIN_SYS_AUTOSTART)) return true;
    try { writeIfChanged(LIN_AUTOSTART, linDesktop()); return true; } catch { return false; }
  }
  // enabled:true also flips the "Startup apps" switch back on if it was disabled
  app.setLoginItemSettings({ openAtLogin: true, enabled: true, args: ['--hidden'] });
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
}
function disableAutoStart() {
  if (PACKED && IS_WIN) app.setLoginItemSettings({ openAtLogin: false, args: ['--hidden'] });
  if (PACKED && IS_LIN) { try { fs.rmSync(LIN_AUTOSTART, { force: true }); } catch { /* ignore */ } }
}
function autoStartEnabled() {
  if (IS_MAC) return fs.existsSync(MAC_SYS_PLIST) || fs.existsSync(MAC_USER_PLIST);
  if (IS_LIN) return fs.existsSync(LIN_SYS_AUTOSTART) || fs.existsSync(LIN_AUTOSTART);
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
}

// ---------------- watchdog ----------------
async function macDisabled() {
  const r = await run('/bin/launchctl', ['print-disabled', `gui/${uid()}`]);
  return new RegExp(`"${MAC_LABEL.replace(/\./g, '\\.')}"\\s*=>\\s*(true|disabled)`).test(r.out);
}
const systemctl = (...a) => run('systemctl', ['--user', ...a]);
async function watchdogStatus() {
  if (!ACTIVE()) return 'dev';
  if (IS_LIN) {
    const where = fs.existsSync(LIN_SYS_TIMER) ? 'machine' : fs.existsSync(path.join(LIN_UNIT_DIR, `${LIN_NAME}.timer`)) ? 'user' : 'missing';
    if (where === 'missing') return where;
    const r = await systemctl('is-enabled', `${LIN_NAME}.timer`);
    return /^(enabled|static|alias|indirect)/.test(r.out) || (!r.ok && /not found|no such/i.test(r.err)) ? where : 'disabled';
  }
  if (IS_MAC) {
    const where = fs.existsSync(MAC_SYS_PLIST) ? 'machine' : fs.existsSync(MAC_USER_PLIST) ? 'user' : 'missing';
    if (where !== 'missing' && (await macDisabled())) return 'disabled';
    return where;
  }
  const r = await ps(`$t = Get-ScheduledTask -TaskName 'Claude Usage Tracker' -ErrorAction SilentlyContinue
if (-not $t) { 'missing' } elseif ($t.State -eq 'Disabled') { 'disabled' } elseif ($t.Principal.GroupId) { 'machine' } else { 'user' }`);
  return r.out.split(/\r?\n/).pop() || 'unknown';
}
async function ensureWatchdog() {
  if (!ACTIVE()) return 'dev';
  let st = await watchdogStatus();
  if (st !== 'missing' && st !== 'disabled') return st;
  if (IS_LIN) {
    if (!fs.existsSync(LIN_SYS_TIMER)) {
      writeIfChanged(path.join(LIN_UNIT_DIR, `${LIN_NAME}.service`), linService());
      writeIfChanged(path.join(LIN_UNIT_DIR, `${LIN_NAME}.timer`), LIN_TIMER);
      await systemctl('daemon-reload');
    }
    await systemctl('enable', `${LIN_NAME}.timer`);
    await systemctl('start', `${LIN_NAME}.timer`);
    return watchdogStatus();
  }
  if (IS_MAC) {
    // switched off in System Settings → Login Items: switch it back on for this user
    await run('/bin/launchctl', ['enable', `gui/${uid()}/${MAC_LABEL}`]);
    if (!fs.existsSync(MAC_SYS_PLIST) && !fs.existsSync(MAC_USER_PLIST)) {
      fs.mkdirSync(path.dirname(MAC_USER_PLIST), { recursive: true });
      fs.writeFileSync(MAC_USER_PLIST, macPlist(process.execPath));
      await run('/bin/launchctl', ['bootstrap', `gui/${uid()}`, MAC_USER_PLIST]);
    }
  } else {
    // the machine-wide task (installer) can only be removed by an admin; if it is
    // gone or switched off, fall back to a per-user task
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', watchdogScript(),
      '-Action', 'install', '-Exe', process.execPath]);
  }
  return watchdogStatus();
}
async function removeUserWatchdog() {
  if (!ACTIVE()) return;
  if (IS_LIN) {
    const t = path.join(LIN_UNIT_DIR, `${LIN_NAME}.timer`);
    if (fs.existsSync(t)) {
      await systemctl('disable', '--now', `${LIN_NAME}.timer`);
      for (const f of [t, path.join(LIN_UNIT_DIR, `${LIN_NAME}.service`)]) { try { fs.rmSync(f, { force: true }); } catch { /* ignore */ } }
      await systemctl('daemon-reload');
    }
    return;
  }
  if (IS_MAC) {
    if (fs.existsSync(MAC_USER_PLIST)) {
      await run('/bin/launchctl', ['bootout', `gui/${uid()}/${MAC_LABEL}`]);
      try { fs.rmSync(MAC_USER_PLIST, { force: true }); } catch { /* ignore */ }
    }
    return;
  }
  if ((await watchdogStatus()) === 'user') {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', watchdogScript(), '-Action', 'uninstall']);
  }
}

// ---------------- encrypted backup of the laptop setup ----------------
const PROTECT = `Add-Type -AssemblyName System.Security
$b = [Text.Encoding]::UTF8.GetBytes($env:CUT_IN)
[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b, [Text.Encoding]::UTF8.GetBytes('cut-v1'), 'CurrentUser'))`;
const UNPROTECT = `Add-Type -AssemblyName System.Security
$b = [Convert]::FromBase64String($env:CUT_IN)
[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b, [Text.Encoding]::UTF8.GetBytes('cut-v1'), 'CurrentUser'))`;

async function saveBackup(setup) {
  if (!ACTIVE()) return false;
  if (IS_MAC || IS_LIN) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    const file = IS_MAC ? MAC_BACKUP : LIN_BACKUP;
    const blob = (await safeStorage.encryptStringAsync(JSON.stringify(setup))).toString('base64');
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, blob, { mode: 0o600 }); return true; } catch { return false; }
  }
  const r = await ps(PROTECT, { CUT_IN: JSON.stringify(setup) });
  if (!r.ok || !r.out) return false;
  const blob = r.out.split(/\r?\n/).pop();
  try { fs.mkdirSync(path.dirname(WIN_BACKUP), { recursive: true }); fs.writeFileSync(WIN_BACKUP, blob); } catch { /* ignore */ }
  await run('reg.exe', ['add', REG_KEY, '/v', 'device', '/t', 'REG_SZ', '/d', blob, '/f']);
  return true;
}
async function hasBackup() {
  if (!ACTIVE()) return false;
  if (IS_MAC) return fs.existsSync(MAC_BACKUP);
  if (IS_LIN) return fs.existsSync(LIN_BACKUP);
  if (fs.existsSync(WIN_BACKUP)) return true;
  return (await run('reg.exe', ['query', REG_KEY, '/v', 'device'])).ok;
}
const validSetup = (j) => (j && j.serverUrl && j.publicKey && j.token ? j : null);
async function loadBackup() {
  if (!ACTIVE()) return null;
  if (IS_MAC || IS_LIN) {
    try {
      const blob = fs.readFileSync(IS_MAC ? MAC_BACKUP : LIN_BACKUP, 'utf8').trim();
      const r = await safeStorage.decryptStringAsync(Buffer.from(blob, 'base64'));
      return validSetup(JSON.parse(r.result));
    } catch { return null; }
  }
  const blobs = [];
  try { blobs.push(fs.readFileSync(WIN_BACKUP, 'utf8').trim()); } catch { /* ignore */ }
  const q = await run('reg.exe', ['query', REG_KEY, '/v', 'device']);
  const m = q.out.match(/device\s+REG_SZ\s+(\S+)/);
  if (m) blobs.push(m[1]);
  for (const b of blobs) {
    const r = await ps(UNPROTECT, { CUT_IN: b });
    try {
      const j = validSetup(JSON.parse(r.out.split(/\r?\n/).pop()));
      if (j) return j;
    } catch { /* try next */ }
  }
  return null;
}
async function deleteBackup() {
  if (!ACTIVE()) return;
  if (IS_MAC || IS_LIN) { try { fs.rmSync(IS_MAC ? MAC_BACKUP : LIN_BACKUP, { force: true }); } catch { /* ignore */ } return; }
  try { fs.rmSync(WIN_BACKUP, { force: true }); } catch { /* ignore */ }
  await run('reg.exe', ['delete', REG_KEY, '/v', 'device', '/f']);
}

module.exports = {
  ensureAutoStart, disableAutoStart, autoStartEnabled, watchdogStatus, ensureWatchdog, removeUserWatchdog,
  saveBackup, hasBackup, loadBackup, deleteBackup, MAC_LABEL, macPlist,
};
