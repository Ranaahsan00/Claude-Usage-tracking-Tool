// Sends a new version to every laptop.
//   1. raise "version" in package.json, npm test, npm run dist   (makes dist/win-unpacked)
//   2. node scripts/publish-update.mjs "what is new"             (signs it into build/updates, nothing is sent)
//   3. node scripts/publish-update.mjs "what is new" --push      (puts it on the "updates" branch on GitHub)
// The owner's computer takes it first, employees after the waiting time in Settings.
// build/update-key.pem is the only key laptops accept: keep a backup, never share it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { open, sha256 } = require(path.join(ROOT, 'src/shared/signed.js'));

export function sign(asarFile, out, extra = {}) {
  const asar = require('@electron/asar');
  const version = JSON.parse(asar.extractFile(asarFile, 'package.json').toString()).version;
  asar.extractFile(asarFile, path.join('src', 'main', 'main.js'));
  const buf = fs.readFileSync(asarFile), file = `app-${version}.asar`;
  const m = { version, file, size: buf.length, sha256: sha256(buf), min_shell: '1.7.0', published_at: new Date().toISOString(), ...extra };
  const p = Buffer.from(JSON.stringify(m));
  const signed = { p: p.toString('base64'), s: crypto.sign(null, p, fs.readFileSync(path.join(ROOT, 'build/update-key.pem'), 'utf8')).toString('base64') };
  if (!open(signed)) throw new Error('signature does not match the public key inside the app');
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(asarFile, path.join(out, file)); fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify(signed));
  return m;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const out = path.join(ROOT, 'build', 'updates');
  fs.rmSync(out, { recursive: true, force: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const m = sign(path.join(ROOT, 'dist/win-unpacked/resources/app.asar'), out, { notes: process.argv.slice(2).filter((a) => !a.startsWith('--')).join(' ') });
  if (m.version !== pkg.version) throw new Error(`dist holds ${m.version} but package.json says ${pkg.version}: run npm run dist first`);
  console.log('signed', m.version, (m.size / 1048576).toFixed(1) + ' MB');
  if (process.argv.includes('--push')) {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-upd-')), git = (...a) => execFileSync('git', a, { cwd: tmp, stdio: 'inherit' });
    fs.cpSync(out, tmp, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'README.md'), 'Signed automatic updates for Claude Usage Tracker. Made by scripts/publish-update.mjs, do not edit.\n');
    git('init', '-q', '-b', 'updates'); git('config', 'core.autocrlf', 'false'); git('add', '.'); git('commit', '-q', '-m', 'Update ' + m.version);
    git('push', '-q', '--force', url, 'updates');     // only this generated branch: keeps the newest files, no history
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('sent. Laptops look every 30 minutes.');
  } else console.log('Not sent yet. Add --push to send it.');
}
