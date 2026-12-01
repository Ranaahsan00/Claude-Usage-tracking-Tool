// Builds the macOS app on any OS (Windows included), without Apple tools:
//   dist/Claude-Usage-Tracker-<v>-mac-arm64.zip   Apple Silicon (M1, M2, M3, M4 …)
//   dist/Claude-Usage-Tracker-<v>-mac-x64.zip     Intel Macs
// Each zip holds the app plus "Install Claude Usage Tracker.command", which on the
// Mac copies the app to /Applications, signs it locally (ad-hoc, with macOS's own
// codesign) and turns on "always on" for every user.
// Uses the official Electron build for macOS + dist/win-unpacked/resources/app.asar
// (the app code is identical on every platform). Run `npm run dist` first.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readZip, ZipWriter } from './lib/archives.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const V = pkg.version;
const EV = require('electron/package.json').version;
const APP = 'Claude Usage Tracker.app';
const BUNDLE_ID = pkg.build.appId;
const COPY = pkg.build.copyright || 'Copyright © Wixpa Products';
const ASAR = path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar');
if (!fs.existsSync(ASAR)) throw new Error('Missing ' + ASAR + ' — run: npm run dist');
const TEAM = path.join(ROOT, 'build', 'team.json');
const ICNS = fs.readFileSync(path.join(ROOT, 'build', 'icon.icns'));
const UNINSTALL = fs.readFileSync(path.join(ROOT, 'build', 'mac-uninstall.command'), 'utf8').replace(/\r\n/g, '\n');

function plistSet(xml, key, value) {
  const re = new RegExp(`(<key>${key}</key>\\s*)<string>[^<]*</string>`);
  const esc = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  if (re.test(xml)) return xml.replace(re, `$1<string>${esc}</string>`);
  return xml.replace(/<\/dict>\s*<\/plist>\s*$/, `  <key>${key}</key>\n  <string>${esc}</string>\n</dict>\n</plist>\n`);
}

const INSTALL = `#!/bin/bash
# Claude Usage Tracker ${V} — by Wixpa Products
# Installs the app for every user of this Mac and keeps it "always on".
# Double-click this file in Finder. It asks for an administrator password once.
cd "$(dirname "$0")"
APP_NAME="${APP}"
DEST="/Applications/$APP_NAME"
LABEL="com.wixpa.claude-usage-tracker"
PLIST="/Library/LaunchAgents/$LABEL.plist"
clear
echo "Installing Claude Usage Tracker ${V} (Wixpa Products)…"
echo "Your Mac password is needed once (it is not shown while you type)."
sudo -v || exit 1

CONSOLE_USER=$(stat -f%Su /dev/console)
CUID=$(id -u "$CONSOLE_USER")
launchctl bootout "gui/$CUID/$LABEL" 2>/dev/null
pkill -f "/$APP_NAME/Contents/MacOS/" 2>/dev/null
sleep 1

sudo rm -rf "$DEST"
sudo ditto "$APP_NAME" "$DEST" || { echo "Copy failed"; exit 1; }
sudo xattr -cr "$DEST"
# sign on this Mac (ad-hoc) so macOS accepts the app
sudo codesign --force --deep --sign - "$DEST" >/dev/null 2>&1 || echo "note: codesign reported a problem, continuing"
EXE="$DEST/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$DEST/Contents/Info.plist")"

# always on: starts at login and every 2 minutes, for every user (only an admin can remove it)
sudo tee "$PLIST" >/dev/null <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$EXE</string><string>--hidden</string><string>--from-task</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>120</integer>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
EOF
sudo chown root:wheel "$PLIST"
sudo chmod 644 "$PLIST"
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl enable "gui/$CUID/$LABEL" 2>/dev/null
launchctl bootstrap "gui/$CUID" "$PLIST" 2>/dev/null

open "$DEST"
echo ""
echo "Done. Claude Usage Tracker is in your menu bar (top right)."
echo "Type your name in the window and press 'Request access'."
`;

const README = `Claude Usage Tracker ${V} — by Wixpa Products
==============================================

INSTALL (once per Mac)
1. Double-click "Install Claude Usage Tracker.command".
2. macOS will say it cannot verify the file (it is not from the App Store):
   - macOS 15 Sequoia or newer: open System Settings → Privacy & Security,
     scroll down and click "Open Anyway" next to the message, then confirm.
   - macOS 12 – 14: right-click the file → Open → Open.
3. Terminal opens and asks for the Mac password once. That is all.
4. The app appears in the menu bar. Type your name and press "Request access";
   your admin approves it and the Mac connects by itself.

UNINSTALL
Run "Uninstall Claude Usage Tracker.command" from
/Applications/Claude Usage Tracker.app/Contents/Resources (admin password needed).

Works on macOS 12 Monterey and newer. Use the "arm64" zip on Apple Silicon Macs
(M1, M2, M3, M4 …) and the "x64" zip on Intel Macs.
`;

async function build(arch) {
  const { downloadArtifact } = require('@electron/get');
  const zip = await downloadArtifact({ version: EV, artifactName: 'electron', platform: 'darwin', arch });
  const entries = readZip(zip);
  const top = `Claude-Usage-Tracker-${V}-mac-${arch}`;
  const out = path.join(ROOT, 'dist', `${top}.zip`);
  const z = new ZipWriter(out);
  z.add(top, null, { dir: true, mode: 0o755 });
  let n = 0;
  for (const e of entries) {
    if (!e.name.startsWith('Electron.app/')) continue;            // LICENSE files etc. stay out
    const rel = e.name.slice('Electron.app/'.length);
    if (rel === 'Contents/Resources/default_app.asar') continue;
    const name = `${top}/${APP}/${rel}`;
    if (e.dir) { z.add(name, null, { dir: true, mode: e.mode & 0o7777 || 0o755 }); continue; }
    let data = e.data();
    if (rel === 'Contents/Info.plist') {
      let x = data.toString('utf8');
      for (const [k, v] of [['CFBundleDisplayName', 'Claude Usage Tracker'], ['CFBundleName', 'Claude Usage Tracker'],
        ['CFBundleIdentifier', BUNDLE_ID], ['CFBundleShortVersionString', V], ['CFBundleVersion', V],
        ['NSHumanReadableCopyright', COPY], ['LSApplicationCategoryType', 'public.app-category.productivity']]) x = plistSet(x, k, v);
      data = Buffer.from(x);
    }
    if (rel === 'Contents/Resources/electron.icns') data = ICNS;
    z.add(name, data, { mode: e.mode & 0o7777 || 0o644, symlink: e.symlink });
    n++;
  }
  const res = `${top}/${APP}/Contents/Resources`;
  z.add(`${res}/app.asar`, fs.readFileSync(ASAR));
  if (fs.existsSync(TEAM)) z.add(`${res}/team.json`, fs.readFileSync(TEAM));
  z.add(`${res}/Uninstall Claude Usage Tracker.command`, UNINSTALL, { mode: 0o755 });
  z.add(`${top}/Install Claude Usage Tracker.command`, INSTALL, { mode: 0o755 });
  z.add(`${top}/READ ME FIRST.txt`, README);
  z.close();
  console.log(`wrote ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB, ${n} files from Electron ${EV} ${arch})`);
}

for (const arch of process.argv.slice(2).length ? process.argv.slice(2) : ['arm64', 'x64']) await build(arch);
