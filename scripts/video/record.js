'use strict';
// Makes the promo video without ffmpeg:
//  1. opens the dashboard demo off-screen and captures real app screens
//  2. plays promo.html (canvas animation + Web Audio music) and records it with
//     MediaRecorder (MP4 H.264/AAC when available, else WebM)
// Run:  npx electron scripts/video/record.js            → dist/Claude-Usage-Tracker-promo.mp4
//       npx electron scripts/video/record.js --frames   → also saves check frames
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUT_DIR = path.join(ROOT, 'dist');
const SHOTS = path.join(__dirname, 'shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(win, name, js) {
  if (js) await win.webContents.executeJavaScript(js);
  await sleep(900);
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG());
  console.log('captured', name, img.getSize());
}

async function captureScreens() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const win = new BrowserWindow({ width: 1600, height: 1000, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
  win.webContents.setFrameRate(30);
  const open = async (mode) => {
    await win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'), { query: { demo: mode } });
    await win.webContents.executeJavaScript(`localStorage.setItem('cut.palette','teal'); localStorage.setItem('cut.range','7d'); 1`);
    await win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'), { query: { demo: mode } });
    await sleep(1800);
  };
  await open('admin');
  await shot(win, 'overview', 'window.scrollTo(0,0)');
  await shot(win, 'plan', `document.getElementById('plan-split').scrollIntoView(); window.scrollBy(0,-24)`);
  await shot(win, 'leader', `document.getElementById('leaderboard').closest('.card').scrollIntoView(); window.scrollBy(0,-24)`);
  await shot(win, 'hours', `document.getElementById('hours').closest('.card').scrollIntoView(); window.scrollBy(0,-120)`);
  await shot(win, 'team', `window.scrollTo(0,0); document.querySelector('#tabs button[data-tab=team]').click()`);
  await win.webContents.executeJavaScript(`document.querySelector('#tabs button[data-tab=sessions]').click(); 1`);
  await sleep(800);
  await shot(win, 'sessions', 'window.scrollTo(0,0)');
  await shot(win, 'timeline', `document.querySelector('#sessions tr[data-i]').click()`);
  await sleep(600);
  await win.webContents.executeJavaScript(`document.querySelector('#tl tr.turn') && document.querySelector('#tl tr.turn').click(); 1`);
  await shot(win, 'timeline2');
  await open('employee');
  await shot(win, 'employee');
  await open('setup');
  await shot(win, 'join', `document.getElementById('join-name').value = 'Ali Raza'`);
  await open('pending');
  await shot(win, 'pending');
  win.destroy();
}

async function record(saveFrames) {
  const win = new BrowserWindow({
    width: 1920, height: 1080, show: false, useContentSize: true,
    webPreferences: { offscreen: true, backgroundThrottling: false, nodeIntegration: true, contextIsolation: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.webContents.setFrameRate(60);
  win.webContents.on('console-message', (_e, _l, msg) => console.log('[page]', msg));
  const done = new Promise((resolve, reject) => {
    ipcMain.once('video-done', (_e, info) => resolve(info));
    ipcMain.once('video-error', (_e, err) => reject(new Error(err)));
  });
  const pv = process.argv.find((x) => x.startsWith('--preview='));
  await win.loadFile(path.join(__dirname, 'promo.html'), { query: { out: OUT_DIR, frames: saveFrames ? '1' : '', preview: pv ? pv.split('=')[1] : '' } });
  const info = await done;
  console.log('video written:', info);
  win.destroy();
}

app.whenReady().then(async () => {
  try {
    if (!process.argv.includes('--no-shots')) await captureScreens();
    if (!process.argv.includes('--shots-only')) await record(process.argv.includes('--frames'));
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  }
  app.quit();
});
app.on('window-all-closed', () => {});
