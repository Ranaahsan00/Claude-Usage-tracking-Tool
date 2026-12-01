// Builds the Linux packages on any OS (Windows included) from dist/linux-unpacked:
//   dist/claude-usage-tracker_<v>_amd64.deb          Ubuntu / Debian / Mint / Pop!_OS …
//   dist/claude-usage-tracker-<v>-linux-x64.tar.gz   any other distro (with install.sh)
// Run `npx electron-builder --linux dir --x64` first (npm run dist:linux does both).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TarWriter, arArchive, walk } from './lib/archives.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const V = pkg.version;
const SRC = path.join(ROOT, 'dist', 'linux-unpacked');
const APPDIR = '/opt/claude-usage-tracker';
const NAME = 'claude-usage-tracker';
if (!fs.existsSync(path.join(SRC, NAME))) throw new Error('Missing ' + SRC + ' — run: npx electron-builder --linux dir --x64');

const isExec = (rel) => rel === NAME || rel === 'chrome-sandbox' || rel === 'chrome_crashpad_handler' || /\.so(\.\d+)*$/.test(rel);
const files = walk(SRC.replace(/\\/g, '/'));
const ICON = fs.readFileSync(path.join(ROOT, 'build', 'icon-mac.png'));

const desktopApp = `[Desktop Entry]
Name=Claude Usage Tracker
Comment=Claude usage tracking by Wixpa Products
Exec=${APPDIR}/${NAME} %U
Icon=${NAME}
Terminal=false
Type=Application
Categories=Utility;
StartupWMClass=Claude Usage Tracker
`;
const desktopAutostart = `[Desktop Entry]
Type=Application
Name=Claude Usage Tracker
Comment=Claude usage tracking by Wixpa Products
Exec=${APPDIR}/${NAME} --hidden
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
`;
const service = `[Unit]
Description=Claude Usage Tracker (Wixpa Products)
After=graphical-session.target

[Service]
Type=simple
ExecStart=${APPDIR}/${NAME} --hidden --from-task
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
`;
const timer = `[Unit]
Description=Keeps Claude Usage Tracker running

[Timer]
OnStartupSec=45
OnUnitInactiveSec=120
Unit=${NAME}.service

[Install]
WantedBy=timers.target
`;
const postinst = `#!/bin/sh
# Claude Usage Tracker by Wixpa Products
set -e
APP=${APPDIR}
if [ -f "$APP/chrome-sandbox" ]; then chown root:root "$APP/chrome-sandbox"; chmod 4755 "$APP/chrome-sandbox"; fi
ln -sf "$APP/${NAME}" /usr/bin/${NAME}
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
# always on for every user of this computer: starts at login and comes back if closed
command -v systemctl >/dev/null 2>&1 && systemctl --global enable ${NAME}.timer >/dev/null 2>&1 || true
exit 0
`;
const prerm = `#!/bin/sh
command -v systemctl >/dev/null 2>&1 && systemctl --global disable ${NAME}.timer >/dev/null 2>&1 || true
pkill -f "${APPDIR}/${NAME}" >/dev/null 2>&1 || true
exit 0
`;
const postrm = `#!/bin/sh
rm -f /usr/bin/${NAME}
exit 0
`;
const sizeKb = Math.ceil(files.filter((f) => !f.isDir).reduce((a, f) => a + fs.statSync(f.abs).size, 0) / 1024);
const control = `Package: ${NAME}
Version: ${V}
Architecture: amd64
Maintainer: Wixpa Products
Installed-Size: ${sizeKb}
Depends: libnss3, libgbm1, libgtk-3-0 | libgtk-3-0t64, libasound2 | libasound2t64
Recommends: libsecret-1-0, libnotify4, libappindicator3-1 | libayatana-appindicator3-1, xdg-utils
Section: utils
Priority: optional
Description: Claude Usage Tracker by Wixpa Products
 Shows which employee uses the team's Claude plan, with which model and when.
 Only times, models and token counts are uploaded, never chat content.
`;

// ---------------------------------------------------------------- .deb
{
  const data = new TarWriter();
  const dirs = new Set();
  const mk = (p) => { const parts = p.split('/').filter(Boolean); let cur = '.'; for (const x of parts) { cur += '/' + x; if (!dirs.has(cur)) { dirs.add(cur); data.dir(cur); } } };
  mk(APPDIR);
  for (const f of files) {
    const dest = '.' + APPDIR + '/' + f.rel;
    if (f.isDir) { mk(APPDIR + '/' + f.rel); continue; }
    data.file(dest, fs.readFileSync(f.abs), isExec(f.rel) ? 0o755 : 0o644);
  }
  mk('/usr/share/applications'); data.file(`./usr/share/applications/${NAME}.desktop`, desktopApp);
  mk('/usr/share/icons/hicolor/512x512/apps'); data.file(`./usr/share/icons/hicolor/512x512/apps/${NAME}.png`, ICON);
  mk('/etc/xdg/autostart'); data.file(`./etc/xdg/autostart/${NAME}.desktop`, desktopAutostart);
  mk('/etc/systemd/user'); data.file(`./etc/systemd/user/${NAME}.service`, service); data.file(`./etc/systemd/user/${NAME}.timer`, timer);
  mk('/usr/share/doc/' + NAME); data.file(`./usr/share/doc/${NAME}/copyright`, `Claude Usage Tracker\nCopyright (c) 2026 Wixpa Products. All rights reserved.\n`);

  const ctl = new TarWriter();
  ctl.dir('.');
  ctl.file('./control', control);
  ctl.file('./postinst', postinst, 0o755);
  ctl.file('./prerm', prerm, 0o755);
  ctl.file('./postrm', postrm, 0o755);

  const deb = arArchive([
    { name: 'debian-binary', data: Buffer.from('2.0\n') },
    { name: 'control.tar.gz', data: ctl.gz() },
    { name: 'data.tar.gz', data: data.gz() },
  ]);
  const out = path.join(ROOT, 'dist', `${NAME}_${V}_amd64.deb`);
  fs.writeFileSync(out, deb);
  console.log('wrote', out, (deb.length / 1048576).toFixed(1) + ' MB');
}

// ---------------------------------------------------------------- .tar.gz + install.sh
{
  const top = `${NAME}-${V}-linux-x64`;
  const t = new TarWriter();
  t.dir(top); t.dir(top + '/app');
  for (const f of files) {
    if (f.isDir) { t.dir(`${top}/app/${f.rel}`); continue; }
    t.file(`${top}/app/${f.rel}`, fs.readFileSync(f.abs), isExec(f.rel) ? 0o755 : 0o644);
  }
  const install = `#!/bin/sh
# Claude Usage Tracker by Wixpa Products — installer for any Linux distribution.
# Run:  sudo ./install.sh
set -e
if [ "$(id -u)" != "0" ]; then echo "Please run:  sudo ./install.sh"; exit 1; fi
HERE="$(cd "$(dirname "$0")" && pwd)"
APP=${APPDIR}
pkill -f "$APP/${NAME}" >/dev/null 2>&1 || true
rm -rf "$APP"; mkdir -p "$APP"
cp -a "$HERE/app/." "$APP/"
chown -R root:root "$APP"
chmod 4755 "$APP/chrome-sandbox"
ln -sf "$APP/${NAME}" /usr/bin/${NAME}
mkdir -p /usr/share/applications /usr/share/icons/hicolor/512x512/apps /etc/xdg/autostart /etc/systemd/user
cat > /usr/share/applications/${NAME}.desktop <<'EOF'
${desktopApp}EOF
cp "$HERE/icon.png" /usr/share/icons/hicolor/512x512/apps/${NAME}.png
cat > /etc/xdg/autostart/${NAME}.desktop <<'EOF'
${desktopAutostart}EOF
cat > /etc/systemd/user/${NAME}.service <<'EOF'
${service}EOF
cat > /etc/systemd/user/${NAME}.timer <<'EOF'
${timer}EOF
command -v systemctl >/dev/null 2>&1 && systemctl --global enable ${NAME}.timer >/dev/null 2>&1 || true
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q || true
echo "Installed. Open 'Claude Usage Tracker' from your apps menu (it also starts by itself at the next login)."
`;
  const uninstall = `#!/bin/sh
# Claude Usage Tracker by Wixpa Products — remove everything.  Run:  sudo ./uninstall.sh
if [ "$(id -u)" != "0" ]; then echo "Please run:  sudo ./uninstall.sh"; exit 1; fi
command -v systemctl >/dev/null 2>&1 && systemctl --global disable ${NAME}.timer >/dev/null 2>&1
pkill -f "${APPDIR}/${NAME}" >/dev/null 2>&1
rm -rf ${APPDIR} /usr/bin/${NAME} /usr/share/applications/${NAME}.desktop /usr/share/icons/hicolor/512x512/apps/${NAME}.png
rm -f /etc/xdg/autostart/${NAME}.desktop /etc/systemd/user/${NAME}.service /etc/systemd/user/${NAME}.timer
echo "Removed."
`;
  t.file(`${top}/install.sh`, install, 0o755);
  t.file(`${top}/uninstall.sh`, uninstall, 0o755);
  t.file(`${top}/icon.png`, ICON);
  t.file(`${top}/README.txt`, `Claude Usage Tracker ${V} — by Wixpa Products\n\nInstall:    sudo ./install.sh\nUninstall:  sudo ./uninstall.sh\n\nOn Ubuntu / Debian you can instead double-click the .deb file.\n`);
  const out = path.join(ROOT, 'dist', `${top}.tar.gz`);
  fs.writeFileSync(out, t.gz());
  console.log('wrote', out, (fs.statSync(out).size / 1048576).toFixed(1) + ' MB');
}
