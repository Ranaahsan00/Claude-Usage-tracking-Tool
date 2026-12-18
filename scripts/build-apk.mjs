// Builds the Android admin app (mobile/) into dist/Claude-Usage-Admin-<version>.apk
// with only the Android SDK and a JDK: no Gradle, no Flutter.
//   node scripts/build-apk.mjs
// Needs: JDK 17+ on PATH (javac, keytool), Android SDK (ANDROID_HOME or %LOCALAPPDATA%\Android\Sdk)
// with build-tools and a platform. The signing key is created once in build/ (keep it: updates
// must be signed with the same key to install over the old app).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOB = path.join(ROOT, 'mobile');
const OUT = path.join(MOB, 'build');
const VERSION = '1.0.0', VERSION_CODE = '1';
const APK = path.join(ROOT, 'dist', `Claude-Usage-Admin-${VERSION}.apk`);

const SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
const newest = (dir, re) => fs.readdirSync(dir).filter((d) => re.test(d)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
const BT = path.join(SDK, 'build-tools', newest(path.join(SDK, 'build-tools'), /^\d/));
const PLATFORM = path.join(SDK, 'platforms', newest(path.join(SDK, 'platforms'), /^android-\d+$/), 'android.jar');
const win = process.platform === 'win32';
const tool = (n) => path.join(BT, n + (win ? (/^(d8|apksigner)$/.test(n) ? '.bat' : '.exe') : ''));

function run(file, args, opts = {}) {
  console.log('>', path.basename(file), args.filter((a) => !/^pass:/.test(a)).slice(0, 6).join(' '), args.length > 6 ? '…' : '');
  // .bat files need a shell on Windows; quote everything ourselves
  if (win && file.endsWith('.bat')) {
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    return execFileSync('cmd.exe', ['/d', '/s', '/c', `"${[q(file), ...args.map(q)].join(' ')}"`], { stdio: 'inherit', windowsVerbatimArguments: true, ...opts });
  }
  return execFileSync(file, args, { stdio: 'inherit', ...opts });
}
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

fs.rmSync(OUT, { recursive: true, force: true });
for (const d of ['res', 'assets', 'gen', 'classes', 'dex']) fs.mkdirSync(path.join(OUT, d), { recursive: true });
console.log('SDK', SDK, '\nbuild-tools', BT, '\nplatform', PLATFORM);

// 1) resources: the project's res/ + the app icon
fs.cpSync(path.join(MOB, 'res'), path.join(OUT, 'res'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'res', 'drawable-nodpi'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'build', 'icon.png'), path.join(OUT, 'res', 'drawable-nodpi', 'icon.png'));

// 2) the page + the team's server address (build/team.json: URL + publishable key, no secrets)
fs.cpSync(path.join(MOB, 'assets'), path.join(OUT, 'assets'), { recursive: true });
let team = {};
try { team = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'team.json'), 'utf8')); } catch { console.log('no build/team.json: the app will ask for the server'); }
fs.writeFileSync(path.join(OUT, 'assets', 'config.js'),
  `window.CUT_CONFIG = ${JSON.stringify({ serverUrl: team.serverUrl || '', publicKey: team.publicKey || '' })};\n`);

// 3) compile + link resources
run(tool('aapt2'), ['compile', '--dir', path.join(OUT, 'res'), '-o', path.join(OUT, 'res.zip')]);
run(tool('aapt2'), ['link', '-o', path.join(OUT, 'base.apk'), '-I', PLATFORM,
  '--manifest', path.join(MOB, 'AndroidManifest.xml'), '-A', path.join(OUT, 'assets'),
  '--java', path.join(OUT, 'gen'), '--min-sdk-version', '24', '--target-sdk-version', '34',
  '--version-code', VERSION_CODE, '--version-name', VERSION, path.join(OUT, 'res.zip')]);

// 4) Java → classes → dex
const sources = [...walk(path.join(MOB, 'src')), ...walk(path.join(OUT, 'gen'))].filter((f) => f.endsWith('.java'));
run('javac', ['-source', '8', '-target', '8', '-Xlint:-options', '-encoding', 'UTF-8', '-classpath', PLATFORM, '-d', path.join(OUT, 'classes'), ...sources]);
const classes = walk(path.join(OUT, 'classes')).filter((f) => f.endsWith('.class'));
run(tool('d8'), ['--release', '--min-api', '24', '--lib', PLATFORM, '--output', path.join(OUT, 'dex'), ...classes]);

// 5) put classes.dex into the apk, align, sign
run(tool('aapt'), ['add', path.join(OUT, 'base.apk'), 'classes.dex'], { cwd: path.join(OUT, 'dex') });
run(tool('zipalign'), ['-f', '-p', '4', path.join(OUT, 'base.apk'), path.join(OUT, 'aligned.apk')]);

const KS = path.join(ROOT, 'build', 'mobile-release.jks'), KSPASS = path.join(ROOT, 'build', 'mobile-release.pass');
if (!fs.existsSync(KS)) {
  fs.writeFileSync(KSPASS, crypto.randomBytes(18).toString('base64url'));
  run('keytool', ['-genkeypair', '-keystore', KS, '-alias', 'usage-admin', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-storepass', fs.readFileSync(KSPASS, 'utf8'), '-keypass', fs.readFileSync(KSPASS, 'utf8'), '-dname', 'CN=Wixpa Products, O=Wixpa Products']);
}
const pass = fs.readFileSync(KSPASS, 'utf8').trim();
fs.mkdirSync(path.dirname(APK), { recursive: true });
run(tool('apksigner'), ['sign', '--ks', KS, '--ks-key-alias', 'usage-admin', '--ks-pass', 'pass:' + pass, '--key-pass', 'pass:' + pass, '--out', APK, path.join(OUT, 'aligned.apk')]);
run(tool('apksigner'), ['verify', '--print-certs', APK]);
console.log(`\nwrote ${APK} (${(fs.statSync(APK).size / 1024).toFixed(0)} KB)`);
