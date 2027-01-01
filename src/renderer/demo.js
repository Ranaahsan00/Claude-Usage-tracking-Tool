'use strict';
// Demo data so the dashboard can be previewed in a normal browser
// (open src/renderer/index.html?demo). Not used inside the real app.
(function () {
  if (window.api) return;
  const params = new URLSearchParams(location.search);
  const mode = params.get('demo') || 'admin';

  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const now = Date.now();
  const names = ['Oliver Bennett', 'Emily Clarke', 'James Walker', 'Sophie Hughes', 'Harry Mitchell', 'Charlotte Reed'];
  const devices = names.map((n, i) => ({
    id: 'dev-' + i, name: n, created_at: new Date(now - 20 * 864e5).toISOString(), revoked_at: null,
    last_seen_at: new Date(now - (i === 4 ? 3 * 3600e3 : 4000 + i * 900)).toISOString(), online: i !== 4,
    hostname: 'OFFICE-PC-' + (i + 1), os_user: n.split(' ')[0].toLowerCase(), platform: 'win32', agent_version: '1.0.0',
    account_uuid: i < 3 ? 'acc-1' : 'acc-2', status: { pending: 0, oauth: i === 0 ? 'ok' : i === 3 ? 'expired' : 'no-login', guard: { checked_at: now, autostart: true, backup: true, watchdog: i === 4 ? 'user' : 'machine' } },
  }));
  const models = ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
  const price = { 'claude-fable-5-2': [8, 40, 16, 0.2], 'claude-opus-5-5': [4, 20, 8, 0.2], 'claude-sonnet-5-5': [2, 10, 4, 0.1], 'claude-haiku-5-5': [0.1, 0.5, 0.2, 0.01] };
  // James is the heavy Fable user
  const profile = [[0.05, 0.8, 0.12, 0.03], [0.02, 0.5, 0.45, 0.03], [0.7, 0.25, 0.05, 0], [0.04, 0.6, 0.3, 0.06], [0.1, 0.7, 0.2, 0], [0, 0.3, 0.6, 0.1]];
  const volume = [1.0, 0.6, 2.4, 0.8, 0.5, 0.35];
  const titles = ['Fix checkout bug in Shopify theme', 'Refactor auth middleware', 'Write SEO blog outline', 'Landing page redesign', 'Debug Flutter build on Android', 'Product CSV import script', 'API rate limiter', 'Client proposal draft', 'Migrate DB to Postgres', 'Chrome extension popup UI', 'Unit tests for invoices', 'Optimize image pipeline'];
  const projects = ['shop-theme', 'backend-api', 'marketing', 'website', 'mobile-app', 'tools'];

  function overview({ from, to }) {
    const f = Date.parse(from), t = Math.min(Date.parse(to), now);
    const daily = {}, byDev = {}, byModel = {}, byDM = {}, sessions = [], byHour = {};
    const acctOf = (di) => (di < 3 ? 'acc-1' : 'acc-2');
    const add = (o, k, r) => { const x = (o[k] = o[k] || { requests: 0, tokens: 0, output: 0, cost: 0, input: 0, cache_write: 0, cache_read: 0 }); for (const kk in r) x[kk] = (x[kk] || 0) + r[kk]; return x; };
    for (let day = new Date(new Date(f).setHours(0, 0, 0, 0)); day.getTime() < t; day = new Date(day.getTime() + 864e5)) {
      const z2 = (n) => String(n).padStart(2, '0');
      const dk = `${day.getFullYear()}-${z2(day.getMonth() + 1)}-${z2(day.getDate())}`;
      devices.forEach((dv, di) => {
        const wk = day.getDay() === 0 ? 0.15 : 1;
        models.forEach((m, mi) => {
          const share = profile[di][mi];
          if (!share) return;
          const calls = Math.round(320 * volume[di] * share * wk * (0.6 + rnd() * 0.8));
          if (!calls) return;
          const o = calls * 900, cr = calls * 95000, cw = calls * 2600, i = calls * 40;
          const p = price[m];
          const cost = (i * p[0] + o * p[1] + cw * p[2] + cr * p[3]) / 1e6;
          const r = { requests: calls, tokens: i + o + cw + cr, output: o, cost, input: i, cache_write: cw, cache_read: cr };
          const k = dv.id + '|' + dk;
          add(daily, k, { tokens: r.tokens, output: o, cost }).d = dk;
          daily[k].device_id = dv.id;
          add(byDev, dv.id, r).device_id = dv.id;
          add(byModel, m, r).model = m;
          add(byDM, dv.id + '|' + m, r);
          byDM[dv.id + '|' + m].device_id = dv.id; byDM[dv.id + '|' + m].model = m; byDM[dv.id + '|' + m].account_uuid = acctOf(di);
          for (let h = 0; h < 24; h++) {   // office hours mostly; James also late at night
            const w = (h >= 9 && h < 18 ? 1 : 0.03) + (di === 2 && (h >= 22 || h < 3) ? 0.9 : 0);
            const k2 = dv.id + '|' + h;
            const x = (byHour[k2] = byHour[k2] || { device_id: dv.id, h, requests: 0, tokens: 0, cost: 0 });
            x.requests += calls * w / 10; x.tokens += r.tokens * w / 10; x.cost += cost * w / 10;
          }
        });
      });
    }
    seed = 11;
    for (let k = 0; k < 40; k++) {
      const di = Math.floor(rnd() * 6), mi = profile[di].findIndex((p, idx) => rnd() < p * 1.6 || idx === 1);
      const m = models[Math.max(0, mi)];
      const last = now - rnd() * Math.max(1, t - f);
      const n = Math.round(20 + rnd() * 260);
      const p = price[m];
      const cost = (n * 900 * p[1] + n * 95000 * p[3] + n * 2600 * p[2]) / 1e6;
      const hrs = di === 2 && k % 2 ? [22, 23, 0, 1] : [10, 11, 14, 15, 16];
      sessions.push({ session_id: 's' + k, device_id: devices[di].id, n, hours: hrs, prompts: Math.round(n / 9), tok: n * 98500, o: n * 900, cost, first_ts: new Date(last - 3600e3).toISOString(), last_ts: new Date(last).toISOString(), models: { [m]: cost }, title: titles[k % titles.length], project: projects[k % projects.length], source: k % 9 === 0 ? 'cli' : 'desktop', kind: k % 7 === 0 ? 'cloud' : 'local' });
    }
    sessions.sort((a, b) => b.last_ts.localeCompare(a.last_ts));
    const totals = Object.values(byDev).reduce((a, r) => { for (const k in r) if (typeof r[k] === 'number') a[k] = (a[k] || 0) + r[k]; return a; }, {});
    const sc = {};
    for (const s of sessions) sc[s.device_id] = (sc[s.device_id] || 0) + 1;
    const byDevA = Object.values(byDev).map((r) => ({ ...r, account_uuid: acctOf(devices.findIndex((x) => x.id === r.device_id)), last_ts: new Date(now - rnd() * 3600e3).toISOString() }));
    const planOf = (acc, pct, src, ago, before) => {
      const ds = byDevA.filter((r) => r.account_uuid === acc);
      const tot = ds.reduce((a, r) => a + r.cost, 0) * 0.4;
      return { org_uuid: acc === 'acc-1' ? 'org-1' : 'org-2', accounts: [acc], pct, source: src, captured_at: new Date(now - ago).toISOString(),
        resets_at: new Date(now + 2.6 * 864e5).toISOString(), reset_known: true, week_start: new Date(now - 4.4 * 864e5).toISOString(),
        weight_before_reading: tot * before, weight_total: tot,
        by_device: ds.map((r) => ({ device_id: r.device_id, requests: Math.round(r.requests * 0.4), tokens: r.tokens * 0.4, cost: r.cost * 0.4, fable_cost: (byDM[r.device_id + '|claude-fable-5-2'] || { cost: 0 }).cost * 0.4, last_ts: r.last_ts })) };
    };
    const pc = {};
    for (const s of sessions) pc[s.device_id] = (pc[s.device_id] || 0) + s.prompts;
    return {
      by_device_account: byDevA, by_hour: Object.values(byHour), prompt_counts: pc,
      plan: [planOf('acc-1', 81, 'oauth', 40e3, 1), planOf('acc-2', 70, 'desktop', 5 * 3600e3, 0.82)],
      totals, by_device: Object.values(byDev).map((r) => ({ ...r, last_ts: new Date(now - rnd() * 3600e3).toISOString() })),
      by_model: Object.values(byModel), by_device_model: Object.values(byDM), daily: Object.values(daily), sessions, session_counts: sc, devices,
      accounts: [{ account_uuid: 'acc-1', email: 'team@company.com', display_name: 'Company', org_uuid: 'org-1', org_name: 'Company', plan_tier: 'default_claude_max_20x', first_seen_at: new Date(now - 20 * 864e5).toISOString(), last_seen_at: new Date(now - 5000).toISOString() },
        { account_uuid: 'acc-2', email: 'second@company.com', display_name: 'Second', org_uuid: 'org-2', org_name: 'Second', plan_tier: 'default_claude_max_20x', first_seen_at: new Date(now - 10 * 864e5).toISOString(), last_seen_at: new Date(now - 8000).toISOString() }],
      limits: [
        { org_uuid: 'org-2', source: 'desktop', email: 'second@company.com', captured_at: new Date(now - 5 * 3600e3).toISOString(), buckets: { seven_day: { pct: 70 } } },
        { org_uuid: 'org-1', source: 'oauth', email: 'team@company.com', captured_at: new Date(now - 40e3).toISOString(), buckets: { five_hour: { pct: 38, resets_at: new Date(now + 2.3 * 3600e3).toISOString() }, seven_day: { pct: 81, resets_at: new Date(now + 2.6 * 864e5).toISOString() }, seven_day_fable: { pct: 64, resets_at: new Date(now + 2.6 * 864e5).toISOString() } } },
      ],
      limit_hits: [{ id: 'h1', device_id: 'dev-2', ts: new Date(now - 6.5 * 864e5).toISOString(), limit_type: 'seven_day', resets_at: new Date(now - 4.4 * 864e5).toISOString(), session_id: 's2' }],
      limit_history: [],
      settings: { prompt_text: true, update_policy: { paused: false, hold_hours: 0, hold_set: true } },
    };
  }
  // the split the way the database sends it (1.7)
  const overview17 = (p) => {
    const o = overview(p);
    for (const x of o.plan || []) {
      const one = x.org_uuid === 'org-1', tot = Number(x.weight_total) || 1, now = one ? 81 : 74, cl = one ? [['dev-1', 14.2, 11300]] : [['dev-4', 9.4, 8200], ['dev-5', 21, 15400]];
      const local = now - cl.reduce((a, c) => a + c[1], 0) - (one ? 0 : 4);
      Object.assign(x, { tier: 'default_claude_max_20x', rate: local / tot, calibrated: true, now, fresh: one, in_week: one, untracked: one ? 0 : 4,
        cloud: cl.map((c, i) => ({ device_id: c[0], session_id: 'session_demo' + i, kind: 'cloud', pct: c[1], secs: c[2] })), cloud_pct: cl.reduce((a, c) => a + c[1], 0) });
      for (const d of x.by_device) d.of_limit = (local * Number(d.cost)) / tot;
    }
    return o;
  };
  const TEXTS = ['Fix the checkout total when a coupon and a gift card are used together. Add a test for it.', 'why is the build failing on android?', 'Write the product page copy for the new running shoes in a friendly tone, 3 short paragraphs, and keep the size chart link.', 'ok now push it', 'Refactor the auth middleware so expired sessions go to /login instead of a blank page.\n\nKeep the old cookie name.', '/model opus', 'Use the key [hidden] for staging'];

  const stats = {};
  for (let k = 0; k < 10; k++) {
    const d = new Date(now - k * 864e5); const z = (n) => String(n).padStart(2, '0');
    stats[`${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`] = { 'claude-opus-5-5': { n: 120 + k * 7, i: 5000, o: 90000, cw: 300000, cr: 11000000, cost: 4.2 + k / 3 } };
  }
  const agent = { last_sync_at: now - 3000, pending: 0, account: { email: 'team@company.com' }, files: 42, sessions: 18, roots: ['x'], uploaded_events: 1234, stats, policy: { prompt_text: true, prompt_since: new Date(now - 864e5).toISOString() },
    usage: { accounts: [{ email: 'team@company.com', now: 81, mine: 29.4, tracked: 15.2, cloud: 14.2, today: 3.1, resets_at: new Date(now + 2.6 * 864e5).toISOString(), current: true }, { email: 'second@company.com', now: 74, mine: 2.3, tracked: 2.3, cloud: 0, today: 0, resets_at: new Date(now + 1.1 * 864e5).toISOString(), current: false }] }, today: Object.values(stats)[0] };

  const st = {
    configured: !['setup', 'pending'].includes(mode), deviceName: mode === 'employee' ? 'Oliver Bennett' : 'Owner laptop', serverUrl: 'https://demo.supabase.co',
    platform: 'win32', publisher: 'Wixpa Products', team: true, teamName: '',
    join: mode === 'pending' ? { name: 'Oliver Bennett', status: 'pending', at: now - 95e3 } : null,
    admin: mode === 'admin' ? { email: 'owner@company.com', serverUrl: 'https://demo.supabase.co' } : null,
    agent, oauthLimits: true, version: '1.7.0', update: { version: '1.7.0', shell: '1.7.0', latest: '1.7.1', state: 'waiting' }, autoStart: true, locked: mode === 'employee',
    guard: { checked_at: now, autostart: true, backup: true, watchdog: 'machine' },
  };
  const ok = (v) => Promise.resolve(v);
  window.api = {
    state: () => ok(st), overview: (p) => ok(overview17(p)),
    prompts: (q) => ok({ prompts: Array.from({ length: 24 }, (_, i) => ({ id: 'p' + i, t: new Date(now - i * 47 * 60e3).toISOString(), d: 'dev-' + (i * 5) % 6, a: 'acc-1', s: 's' + i, src: i % 4 ? 'desktop' : 'cli', kind: 'local', x: i === 9 ? null : TEXTS[i % TEXTS.length], project: ['shop-theme', 'mobile-app', 'backend-api'][i % 3], n: 3 + i, tok: 4e5 * (i + 1), cost: 0.4 + i / 9, models: ['claude-opus-5-6'].concat(i % 5 ? [] : ['claude-fable-5-2']) })).filter((x) => (!q.device || x.d === q.device) && (!q.q || (x.x || '').toLowerCase().includes(q.q.toLowerCase()))) }),
    setSetting: () => ok({}), checkUpdate: () => ok(st.update), installUpdate: () => ok(true), onAgentStatus: () => {},
    sessionDetail: () => {
      const calls = [], prompts = [];
      let t = now - 30 * 3600e3;
      for (let k = 0; k < 14; k++) {
        t += (k === 6 ? 9 : 0.4 + rnd()) * 3600e3 * (k === 3 ? 6 : 0.3);
        prompts.push({ t: new Date(t).toISOString(), x: k === 2 ? null : TEXTS[k % TEXTS.length] });
        const n = 1 + Math.floor(rnd() * 9);
        for (let c = 0; c < n; c++) calls.push({ t: new Date(t + (c + 1) * 21e3).toISOString(), m: k % 5 === 2 ? 'claude-fable-5-2' : 'claude-opus-5-5', i: 6, o: 900, cw: 2600, cr: 95000, sc: c === 3, cost: 0.06 + rnd() * 0.05 });
      }
      return ok({ session: {}, calls, prompts });
    },
    applySetupCode: () => Promise.reject(new Error('Demo mode')), adminSignIn: () => Promise.reject(new Error('Demo mode')),
    adminSignOut: () => ok(st), createDevice: (n) => ok({ name: n, code: 'CUT1.demo-code' }), rotateDevice: () => ok({ name: 'x', code: 'CUT1.demo' }),
    updateDevice: () => ok({}), deleteDevice: () => ok({}), deleteAccount: () => ok({}), trackThisComputer: () => ok(st), forgetDevice: () => ok(st),
    syncNow: () => ok(true), setOauthLimits: () => ok(st), setAutoStart: () => ok(st), copy: () => ok(true), quit: () => ok(true),
    onStateChanged: () => {}, setTeamCode: () => ok(st), cancelJoin: () => { st.join = null; return ok(st); }, checkJoin: () => ok(st),
    requestJoin: (name) => { st.join = { name, status: 'pending', at: Date.now() }; return ok(st); },
    requests: () => ok({ join_open: true, requests: [
      { id: 'r1', name: 'Thomas Wright', hostname: 'DESKTOP-7QK2', os_user: 'thomas', platform: 'win32 10.0.26200', status: 'pending', created_at: new Date(now - 4 * 60e3).toISOString() },
      { id: 'r2', name: 'Lucy Parker', hostname: 'Lucys-MacBook-Air', os_user: 'lucy', platform: 'darwin 24.1.0', status: 'pending', created_at: new Date(now - 40 * 60e3).toISOString() },
      { id: 'r3', name: 'Harry Mitchell', hostname: 'OFFICE-PC-5', status: 'approved', created_at: new Date(now - 9e6).toISOString(), decided_at: new Date(now - 8e6).toISOString() },
    ] }),
    decideRequest: () => ok({ ok: true }), setJoinOpen: () => ok({ ok: true }), teamCode: () => ok('CUTTEAM.demo'),
  };
})();
