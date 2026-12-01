'use strict';
// Runs one collection pass on THIS computer without uploading anything and
// prints a summary. Usage: npm run dry-run   (add --limits to test plan limits)
const { Collector } = require('../src/agent/collector');
const { modelLabel } = require('../src/shared/pricing');

(async () => {
  const t0 = Date.now();
  const c = new Collector(null, { oauthLimits: process.argv.includes('--limits') });
  const out = await c.tick();
  const t1 = Date.now();
  const second = await c.tick(); // must be (nearly) empty: incremental
  const sum = c.summary();

  const byModel = {};
  for (const e of out.events) {
    const k = modelLabel(e.m);
    const r = (byModel[k] = byModel[k] || { requests: 0, output: 0, tokens: 0 });
    r.requests++; r.output += e.o; r.tokens += e.i + e.o + e.cw + e.cr;
  }
  const kinds = {};
  for (const s of out.sessions) kinds[`${s.src}/${s.kind}`] = (kinds[`${s.src}/${s.kind}`] || 0) + 1;

  console.log('first pass ms     :', t1 - t0);
  console.log('account           :', sum.account ? `${sum.account.uuid.slice(0, 8)}… tier=${sum.account.tier}` : 'none');
  console.log('desktop roots     :', sum.roots.length);
  console.log('transcript files  :', sum.files);
  console.log('events            :', out.events.length, 'limit hits:', out.hits.length);
  console.log('sessions          :', out.sessions.length, kinds);
  console.log('untitled sessions :', out.sessions.filter((s) => !s.title).length);
  console.table(byModel);
  console.log('limits            :', JSON.stringify(out.limits.map((l) => ({ source: l.source, buckets: l.buckets }))));
  if (sum.oauthError) console.log('oauth error       :', sum.oauthError);
  console.log('second pass       : events', second.events.length, 'sessions', second.sessions.length);
  const payloadBytes = Buffer.byteLength(JSON.stringify(out.events.slice(0, 500)));
  console.log('bytes / 500 events:', payloadBytes);
})();
