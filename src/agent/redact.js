'use strict';
// Turns a transcript entry into the text the person typed, without machine-made
// parts and with secrets blanked BEFORE anything leaves the laptop.
const MAX = 4000;
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}/g,
  /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj|or)?[-_A-Za-z0-9]{16,}/g,
  /\b(?:ghp|gho|ghs|ghu|ghr|glpat|xox[abpors]|shpat|shpss|shpca|sbp|npm|hf)[-_][A-Za-z0-9_-]{14,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g, /\bsb_secret_[A-Za-z0-9_-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[0-9A-Za-z_-]{30,}/g,
];
const RE_ASSIGN = /\b((?:[a-z0-9_-]*(?:password|passwd|passcode|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)|pwd|pass|pin|cvv|otp))(["']?\s*(?:[:=]|\bis\b)\s*["']?)([^\s"',;]{4,})/gi;
const RE_URL_CRED = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi;
const RE_CARD = /\b\d(?:[ -]?\d){12,18}\b/g;

function luhn(s) { const d = s.replace(/\D/g, ''); if (d.length < 13 || d.length > 19) return false; let n = 0; for (let i = 0; i < d.length; i++) { let x = +d[d.length - 1 - i]; if (i % 2) { x *= 2; if (x > 9) x -= 9; } n += x; } return n % 10 === 0; }

function redact(t) {
  for (const re of SECRETS) t = t.replace(re, '[hidden]');
  return t.replace(RE_URL_CRED, '$1[hidden]@').replace(RE_ASSIGN, (m, k, sep, v) => (/\bis\b/.test(sep) && !/\d/.test(v) ? m : k + sep + '[hidden]')).replace(RE_CARD, (m) => (luhn(m) ? '[hidden]' : m));
}

function promptText(j) {
  const c = j.message && j.message.content;
  let t = '', img = 0;
  if (typeof c === 'string') t = c;
  else if (Array.isArray(c)) for (const x of c) { if (x && x.type === 'text') t += (t ? '\n' : '') + (x.text || ''); else if (x && (x.type === 'image' || x.type === 'document')) img++; }
  const cmd = t.match(/<command-name>\s*([^<]+?)\s*<\/command-name>/);
  if (cmd) { const a = t.match(/<command-args>([\s\S]*?)<\/command-args>/); t = (cmd[1].startsWith('/') ? '' : '/') + cmd[1] + (a && a[1].trim() ? ' ' + a[1].trim() : ''); }
  t = t.replace(/<(system-reminder|local-command-[a-z]+|ide_[a-z_]+|command-message)\b[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<\/?pasted_content[^>]*>/g, '')
    .replace(/\[Image: source: [^\]]*\]/g, '').replace(/\u0000/g, '').trim();
  t = redact(t);
  if (img) t = (t ? t + '\n' : '') + (img > 1 ? `[${img} attachments]` : '[attachment]');
  return t.length > MAX ? t.slice(0, MAX) + ' …[' + (t.length - MAX) + ' more characters]' : t;
}
module.exports = { promptText, redact };
