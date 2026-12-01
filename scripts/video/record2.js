'use strict';
// Promo videos v3 (sunset theme, story opening, timed captions, music + effects, no voice-over):
//   dist/Claude-Usage-Tracker-promo-16x9.mp4   (YouTube / LinkedIn / Facebook)
//   dist/Claude-Usage-Tracker-reel-9x16.mp4    (Reels / Shorts / TikTok)
// Rendered offline frame by frame (WebCodecs H.264 + AAC, mp4mux.js), so sound and picture never drift.
// Run: npx electron scripts/video/record2.js   Flags: --no-shots  --shots-only  --only=landscape|portrait  --preview=landscape:3,8
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUT_DIR = path.join(ROOT, 'dist');
const SHOTS = path.join(__dirname, 'shots-sunset');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const arg = (k) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.split('=').slice(1).join('=') : null; };

async function shot(win, name, js, wait = 900, swap = null) {
  if (js) await win.webContents.executeJavaScript(js);
  await sleep(wait);
  await win.webContents.executeJavaScript(scrub(swap));
  await sleep(60);
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG());
  console.log('captured', name, img.getSize());
}

// video clean-up: no publisher line, English placeholder names, optional name swap
const scrub = (swap) => `(() => {
  document.querySelectorAll('.by').forEach((e) => e.remove());
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const ts = []; while (w.nextNode()) ts.push(w.currentNode);
  for (const n of ts) { let v = n.nodeValue.replace(/\\s*·?\\s*by Wixpa Products/g, ''); ${swap ? `v = v.replace(/Oliver Bennett/g, ${JSON.stringify(swap)});` : ''} if (v !== n.nodeValue) n.nodeValue = v; }
  document.querySelectorAll('.emp-foot span').forEach((e) => { if (!e.textContent.trim()) { const p = e.previousSibling; if (p && p.nodeType === 3) p.nodeValue = p.nodeValue.replace(/\\s*·\\s*$/, ''); e.remove(); } });
  const a = document.getElementById('add-dev-name'); if (a) a.placeholder = 'Employee name (e.g. Jack – Laptop 2)';
  const j = document.getElementById('join-name'); if (j) j.placeholder = 'e.g. Jack Morgan';
  return 1; })()`;

async function captureScreens() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const win = new BrowserWindow({ width: 1600, height: 1000, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
  win.webContents.setFrameRate(30);
  const open = async (mode) => {
    await win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'), { query: { demo: mode } });
    await win.webContents.executeJavaScript(`localStorage.setItem('cut.palette','sunset'); localStorage.setItem('cut.range','7d'); 1`);
    await win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'), { query: { demo: mode } });
    await sleep(1800);
  };
  const scrollTo = (sel, off = 24) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView(); window.scrollBy(0, -${off}); return 1; })()`;
  await open('admin');
  await shot(win, 'overview', 'window.scrollTo(0,0)');
  await shot(win, 'charts', scrollTo('#ch-daily', 90));
  await shot(win, 'plan', scrollTo('#plan-split'));
  await shot(win, 'leader', scrollTo('#leaderboard', 80));
  await shot(win, 'models', scrollTo('#ch-devmodel', 90));
  await shot(win, 'hours', scrollTo('#hours', 120));
  await shot(win, 'team', `window.scrollTo(0,0); document.querySelector('#tabs button[data-tab=team]').click()`);
  await shot(win, 'settings', `document.querySelector('#tabs button[data-tab=settings]').click()`);
  await win.webContents.executeJavaScript(`document.querySelector('#tabs button[data-tab=sessions]').click(); 1`);
  await sleep(800);
  await shot(win, 'sessions', 'window.scrollTo(0,0)');
  await win.webContents.executeJavaScript(`document.querySelector('#sessions tr[data-i]').click(); 1`);
  await sleep(700);
  await shot(win, 'timeline', `document.querySelector('#tl tr.turn') && document.querySelector('#tl tr.turn').click()`);
  await open('employee');
  await shot(win, 'employee', null, 900, 'Thomas Wright');
  await open('setup');
  await shot(win, 'join', `document.getElementById('join-name').value = 'Thomas Wright'`);
  await open('pending');
  await shot(win, 'pending');
  win.destroy();
}

async function render(format, preview) {
  const [w, h] = format === 'portrait' ? [1080, 1920] : [1920, 1080];
  const win = new BrowserWindow({
    width: w, height: h, show: false, useContentSize: true, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, nodeIntegration: true, contextIsolation: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.webContents.setFrameRate(60);
  win.webContents.on('console-message', (e) => { const m = e.message || ''; if (!/Security Warning|security-warnings|unsafe-eval|consult|will not show|tutorial|risks\.|^\s*$/.test(m)) console.log(`[${format}]`, m); });
  const done = new Promise((resolve, reject) => {
    ipcMain.once('video-done', (_e, info) => resolve(info));
    ipcMain.once('video-error', (_e, err) => reject(new Error(err)));
  });
  await win.loadFile(path.join(__dirname, 'promo2.html'), { query: { format, out: OUT_DIR, preview: preview || '' } });
  const info = await done;
  console.log(`[${format}] done`, JSON.stringify(info));
  win.destroy();
  return info;
}

app.whenReady().then(async () => {
  try {
    if (!process.argv.includes('--no-shots')) await captureScreens();
    if (process.argv.includes('--shots-only')) { app.quit(); return; }
    const pv = arg('preview');
    if (pv) { const [f, times] = pv.split(':'); await render(f, times); }
    else for (const f of arg('only') ? [arg('only')] : ['landscape', 'portrait']) await render(f);
  } catch (e) { console.error(e); process.exitCode = 1; }
  app.quit();
});
app.on('window-all-closed', () => {});
