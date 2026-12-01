'use strict';
// Checks the recorded video: container info, audio level and a few frames.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', '..', 'dist', process.argv[2] || 'Claude-Usage-Tracker-promo-final.mp4');
const OUT = path.join(__dirname, '..', '..', 'dist', 'video-check');

// mp4 boxes: duration + track types
function boxes(buf, start, end, out, depth = 0) {
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p); const type = buf.toString('latin1', p + 4, p + 8);
    let hdr = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); hdr = 16; }
    if (size === 0) size = end - p;
    if (size < 8) break;
    out.push({ type, p, size, hdr });
    if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(type)) boxes(buf, p + hdr, p + size, out, depth + 1);
    p += size;
  }
  return out;
}

app.whenReady().then(async () => {
  const buf = fs.readFileSync(FILE);
  const bx = boxes(buf, 0, buf.length, []);
  const mvhd = bx.find((b) => b.type === 'mvhd');
  const v = buf[mvhd.p + 8];
  const ts = v === 1 ? buf.readUInt32BE(mvhd.p + 28) : buf.readUInt32BE(mvhd.p + 20);
  const du = v === 1 ? Number(buf.readBigUInt64BE(mvhd.p + 32)) : buf.readUInt32BE(mvhd.p + 24);
  const handlers = bx.filter((b) => b.type === 'hdlr').map((b) => buf.toString('latin1', b.p + 16, b.p + 20));
  console.log('container: size', (buf.length / 1048576).toFixed(1) + ' MB', '| duration', (du / ts).toFixed(2) + ' s', '| tracks', handlers.join(','),
    '| codecs', ['avc1', 'mp4a'].filter((c) => buf.includes(Buffer.from(c))).join(','));

  fs.mkdirSync(OUT, { recursive: true });
  const win = new BrowserWindow({ width: 960, height: 540, show: false, webPreferences: { offscreen: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  await win.loadFile(path.join(__dirname, 'blank.html'));
  const res = await win.webContents.executeJavaScript(`(async () => {
    const v = document.getElementById('v'); v.src = ${JSON.stringify('file:///' + FILE.replace(/\\/g, '/'))};
    await new Promise((r) => v.onloadedmetadata = r);
    const c = document.getElementById('c'), g = c.getContext('2d'), frames = {};
    c.width = v.videoWidth / 2; c.height = v.videoHeight / 2;
    for (const t of [0.05, 0.15, 0.27, 0.4, 0.52, 0.64, 0.76, 0.88, 0.97].map((f) => +(f * v.duration).toFixed(1))) {
      v.currentTime = t; await new Promise((r) => v.onseeked = r);
      g.drawImage(v, 0, 0, c.width, c.height); frames[t] = c.toDataURL('image/jpeg', 0.8);
    }
    // audio: decode the file's sound and measure loudness
    const ab = await (await fetch(v.src)).arrayBuffer();
    const ac = new OfflineAudioContext(2, 48000, 48000);
    const au = await ac.decodeAudioData(ab);
    const d = au.getChannelData(0); let peak = 0, sum = 0;
    for (let i = 0; i < d.length; i += 16) { const x = Math.abs(d[i]); if (x > peak) peak = x; sum += x * x; }
    return { w: v.videoWidth, h: v.videoHeight, dur: v.duration, frames, audio: { seconds: au.duration, peak, rms: Math.sqrt(sum / (d.length / 16)) } };
  })()`);
  for (const [t, url] of Object.entries(res.frames)) fs.writeFileSync(path.join(OUT, `${(process.argv[2] || 'v').slice(21, 26)}_v${String(t).replace('.', '_')}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
  console.log('video:', res.w + 'x' + res.h, 'duration', res.dur.toFixed(2), '| audio', JSON.stringify(res.audio));
  app.quit();
});
