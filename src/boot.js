'use strict';
// Starts the newest good version of the app: the one that was installed, or a newer
// one that arrived by automatic update (userData/updates/<version>.asar).
// An update is started only if its signature and checksum are right, and is given up
// for good when it fails to start properly three times in a row.
const { app } = require('electron');
const fs = require('original-fs');          // the plain file system: .asar files as files
const path = require('path');
const { newer, open, sha256 } = require('./shared/signed');

if (!app.requestSingleInstanceLock()) app.quit();
else {
  const BUILT_IN = require('../package.json').version;
  const dir = path.join(app.getPath('userData'), 'updates');
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } };
  const write = (f, o) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, f), JSON.stringify(o)); } catch { /* read-only: run without */ } };
  const boot = Object.assign({ version: null, tries: 0, bad: [] }, read('boot.json'));
  let root = path.join(__dirname, '..'), version = BUILT_IN;

  // the newest update first, then the one before it, then the installed version
  for (const f of ['active.json', 'previous.json']) {
    const act = read(f);
    if (!act || !act.version) continue;
    const m = open(act.signed || {});
    let ok = !!m && m.version === act.version && newer(m.version, BUILT_IN) && !boot.bad.includes(m.version) && !newer(m.min_shell || '0.0.0', BUILT_IN);
    if (ok) {
      if (boot.version !== m.version) { boot.version = m.version; boot.tries = 0; }
      if (boot.tries >= 3) { boot.bad.push(m.version); ok = false; }
    }
    if (ok) { try { ok = sha256(fs.readFileSync(path.join(dir, m.file))) === m.sha256; } catch { ok = false; } }
    if (ok) { boot.tries++; root = path.join(dir, m.file); version = m.version; write('boot.json', boot); break; }
    write('boot.json', boot);
    try { fs.rmSync(path.join(dir, f), { force: true }); } catch { /* ignore */ }
  }
  global.CUT = { shell: BUILT_IN, version, updates: dir };
  try { require(path.join(root, 'src', 'main', 'main.js')); } catch (e) {
    if (version === BUILT_IN) throw e;
    boot.bad.push(version); write('boot.json', boot);       // broken file: go straight back
    app.relaunch({ args: process.argv.slice(1) }); app.exit(0);
  }
}
