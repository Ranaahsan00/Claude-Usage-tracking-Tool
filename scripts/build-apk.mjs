// Builds the Android admin app (Kotlin, android/) into dist/Claude-Usage-Admin-<version>.apk.
//   node scripts/build-apk.mjs
// Needs: JDK 17, the Android SDK (ANDROID_HOME or %LOCALAPPDATA%\Android\Sdk) and Gradle 9.
// Reads build/team.json (server URL + publishable key) and signs with build/mobile-release.jks
// (password in build/mobile-release.pass). Keep that key: updates must be signed with it.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), AND = path.join(ROOT, 'android');
for (const f of ['build/team.json', 'build/mobile-release.jks', 'build/mobile-release.pass'])
  if (!fs.existsSync(path.join(ROOT, f))) { console.error('missing ' + f); process.exit(1); }
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'Library/Android'), 'Android/Sdk');
const lp = path.join(AND, 'local.properties');
if (!fs.existsSync(lp)) fs.writeFileSync(lp, 'sdk.dir=' + sdk.replace(/\\/g, '/') + '\n');
// gradle on PATH, else the newest one the Gradle wrapper downloaded
let gradle = 'gradle';
try { execFileSync(gradle, ['--version'], { stdio: 'ignore', shell: true }); } catch {
  const d = path.join(os.homedir(), '.gradle/wrapper/dists');
  const found = fs.existsSync(d) ? fs.readdirSync(d).filter((x) => /^gradle-9/.test(x)).sort().reverse()
    .flatMap((x) => fs.readdirSync(path.join(d, x)).map((h) => path.join(d, x, h, x.replace(/-(bin|all)$/, ''), 'bin', 'gradle'))).find((g) => fs.existsSync(g + (process.platform === 'win32' ? '.bat' : ''))) : null;
  if (!found) { console.error('Gradle 9 not found: install it or open android/ once in Android Studio'); process.exit(1); }
  gradle = found;
}
execFileSync(gradle, ['-q', 'assembleRelease'], { cwd: AND, stdio: 'inherit', shell: true });
const ver = /versionName\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(AND, 'app/build.gradle.kts'), 'utf8'))[1];
const out = path.join(ROOT, 'dist', `Claude-Usage-Admin-${ver}.apk`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(path.join(AND, 'app/build/outputs/apk/release/app-release.apk'), out);
console.log('built ' + out);
