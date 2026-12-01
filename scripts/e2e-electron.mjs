// Drives the running Electron app over the Chrome DevTools Protocol.
// Start: npx electron . --user-data-dir=<tmp> --remote-debugging-port=9333
// with the mock server on :54399 (PORT=54399 node scripts/mock-supabase.mjs), then: node scripts/e2e-electron.mjs
const PORT = process.env.CDP_PORT || 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let targets = [];
for (let i = 0; i < 90 && !targets.find((t) => t.type === 'page'); i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); } catch { /* not up yet */ }
  await sleep(1000);
}
const page = targets.find((t) => t.type === 'page');
if (!page) { console.log('no page target'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
async function ev(expr) {
  const m = await new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
  if (m.result.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 400));
  return m.result.result.value;
}
async function waitFor(expr, ms = 30000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(500); }
  return false;
}
const text = (sel) => ev(`(document.querySelector(${JSON.stringify(sel)})||{}).innerText||''`);

await waitFor(`[...document.querySelectorAll('.view')].some(v=>!v.classList.contains('hidden'))`, 30000);
console.log('view:', await ev(`[...document.querySelectorAll('.view')].filter(v=>!v.classList.contains('hidden')).map(v=>v.id).join()`));
await ev(`(() => { const s=(id,v)=>{const e=document.getElementById(id); e.value=v;}; s('adm-url','http://127.0.0.1:54399'); s('adm-key','eyJ-test-anon-key'); s('adm-email','owner@test.local'); s('adm-pass','pw'); document.getElementById('btn-admin-login').click(); return 1; })()`);
console.log('admin view:', await waitFor(`!document.getElementById('view-admin').classList.contains('hidden')`));

// track this computer
await ev(`document.querySelector('#tabs button[data-tab=local]').click()`);
await waitFor(`!!document.getElementById('btn-track-here')`);
await ev(`document.getElementById('btn-track-here').click()`);
await waitFor(`!!document.getElementById('p-in')`);
await ev(`(() => { document.getElementById('p-in').value='Owner laptop'; document.getElementById('p-yes').click(); return 1; })()`);
console.log('tracked:', await waitFor(`/Last sync/.test(document.getElementById('local-status').innerText) && /everything uploaded/.test(document.getElementById('local-status').innerText)`, 120000));
console.log((await text('#local-status')).split('\n').slice(0, 14).join(' | '));

// overview
await ev(`document.querySelector('#tabs button[data-tab=overview]').click()`);
await ev(`document.querySelector('#f-range button[data-r="30d"]').click()`);
await waitFor(`/Owner laptop/.test(document.getElementById('leaderboard').innerText)`, 30000);
console.log('LIMITS:', (await text('#limits')).replace(/\n/g, ' | '));
console.log('PLAN SPLIT:', (await text('#plan-split')).replace(/\n/g, ' | ').slice(0, 600));
console.log('HOURS:', (await text('#hours')).replace(/\n/g, ' ').slice(0, 200));
console.log('KPIS:', (await text('#kpis')).replace(/\n/g, ' | '));
console.log('LEADERBOARD:', (await text('#leaderboard')).replace(/\n/g, ' | ').slice(0, 500));
console.log('HITS:', (await text('#hits')).replace(/\n/g, ' | ').slice(0, 300));
await ev(`document.querySelector('#tabs button[data-tab=sessions]').click()`);
await sleep(500);
console.log('SESSIONS:', (await text('#sessions')).split('\n').slice(0, 6).join(' || '));
await ev(`document.querySelector('#sessions tr[data-i]').click()`);
console.log('timeline:', await waitFor(`!!document.getElementById('tl')`, 30000));
console.log('TIMELINE:', (await text('#modal-card')).split('\n').slice(0, 16).join(' | '));
await ev(`document.querySelector('#tl tr.turn').click()`);
console.log('expanded calls rows:', await ev(`document.querySelectorAll('#tl tr.calls .sub tr').length`));
await ev(`document.getElementById('m-close').click()`);
await ev(`document.querySelector('#tabs button[data-tab=team]').click()`);
await sleep(500);
console.log('TEAM:', (await text('#devices')).replace(/\n/g, ' | ').slice(0, 300));
console.log('live:', await text('#live-text'));
// leave the app on the overview tab for a screenshot
await ev(`document.querySelector('#tabs button[data-tab=overview]').click()`);
ws.close();
