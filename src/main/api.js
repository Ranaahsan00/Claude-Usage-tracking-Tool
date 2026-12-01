'use strict';
// Minimal Supabase REST + Auth client (no SDK needed).

function baseUrl(url) {
  let u = String(url || '').trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u;
}

async function request(url, { method = 'POST', key, bearer, body, timeout = 30000 } = {}) {
  const h = { 'Content-Type': 'application/json', apikey: key };
  if (bearer) h.Authorization = 'Bearer ' + bearer;
  else if (/^eyJ/.test(key || '')) h.Authorization = 'Bearer ' + key;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { method, headers: h, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch { /* ignore */ }
    if (!r.ok) {
      const msg = (j && (j.message || j.error_description || j.msg || j.error)) || text.slice(0, 200) || 'HTTP ' + r.status;
      const e = new Error(msg);
      e.status = r.status;
      throw e;
    }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Server did not answer in time');
    if (!e.status) throw new Error('Cannot reach the server — check the URL and your internet connection');
    throw e;
  } finally { clearTimeout(t); }
}

class AdminClient {
  constructor({ serverUrl, publicKey, session }) {
    this.url = baseUrl(serverUrl);
    this.key = publicKey;
    this.session = session || null; // {access_token, refresh_token, expires_at, email}
    this.onSession = null;
  }

  async signIn(email, password) {
    const j = await request(this.url + '/auth/v1/token?grant_type=password', { key: this.key, body: { email, password } });
    this.setSession(j);
    return this.session;
  }

  setSession(j) {
    this.session = {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: Date.now() + (j.expires_in || 3600) * 1000,
      email: (j.user && j.user.email) || (this.session && this.session.email) || null,
    };
    if (this.onSession) this.onSession(this.session);
  }

  async ensureFresh() {
    if (!this.session) throw new Error('Not signed in');
    if (Date.now() < this.session.expires_at - 60 * 1000) return;
    const j = await request(this.url + '/auth/v1/token?grant_type=refresh_token', {
      key: this.key, body: { refresh_token: this.session.refresh_token },
    });
    this.setSession(j);
  }

  async rpc(fn, args = {}) {
    await this.ensureFresh();
    try {
      return await request(this.url + '/rest/v1/rpc/' + fn, { key: this.key, bearer: this.session.access_token, body: args });
    } catch (e) {
      if (e.status === 401) { // token revoked server side → try one refresh
        this.session.expires_at = 0;
        await this.ensureFresh();
        return request(this.url + '/rest/v1/rpc/' + fn, { key: this.key, bearer: this.session.access_token, body: args });
      }
      throw e;
    }
  }

  async signOut() {
    if (this.session) {
      try { await request(this.url + '/auth/v1/logout', { key: this.key, bearer: this.session.access_token }); } catch { /* ignore */ }
    }
    this.session = null;
  }
}

// Validates a device token by sending one empty heartbeat.
async function testDevice(serverUrl, publicKey, token) {
  return request(baseUrl(serverUrl) + '/rest/v1/rpc/ingest', {
    key: publicKey, body: { p_token: token, p_payload: { events: [], sessions: [] } },
  });
}

// Public (no sign-in) function call, e.g. a join request.
async function anonRpc(serverUrl, publicKey, fn, body) {
  return request(baseUrl(serverUrl) + '/rest/v1/rpc/' + fn, { key: publicKey, body });
}

module.exports = { AdminClient, testDevice, baseUrl, anonRpc };
