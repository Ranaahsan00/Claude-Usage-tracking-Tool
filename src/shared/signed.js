'use strict';
// Updates are only accepted when signed with the owner's private key (build/update-key.pem).
const crypto = require('crypto');
const path = require('path');
// developer runs only (never in an installed copy): short waiting times, no changes to this computer
const DEV = process.platform !== 'darwin' && /^electron(\.exe)?$/i.test(path.basename(process.execPath)) && !!process.env.CUT_TEST;
const PUBLIC_KEY = (DEV && process.env.CUT_UPDATE_PUB) || 'MCowBQYDK2VwAyEANmN17nLKJvtdHHTHU7DaWr83bpBVRcC3zKXyAjFtnIw=';

function newer(a, b) {   // is version a newer than b?
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
// { p: base64(JSON), s: base64(signature) } -> the manifest, or null when anything is wrong
function open(signed) {
  try {
    const p = Buffer.from(signed.p, 'base64');
    const key = crypto.createPublicKey({ key: Buffer.from(PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' });
    if (!crypto.verify(null, p, key, Buffer.from(signed.s, 'base64'))) return null;
    const m = JSON.parse(p.toString('utf8'));
    return /^\d+\.\d+\.\d+$/.test(m.version) && /^[0-9a-f]{64}$/.test(m.sha256) && /^[\w.-]+\.asar$/.test(m.file) ? m : null;
  } catch { return null; }
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
module.exports = { DEV, newer, open, sha256 };
