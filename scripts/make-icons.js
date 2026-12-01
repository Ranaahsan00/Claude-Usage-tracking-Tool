'use strict';
// Generates the app/tray icons (a gauge ring) as PNG without extra deps.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// 4x supersampled gauge: dark rounded tile, grey track, orange 75% arc, dot.
function gauge(x, y, s) {
  let acc = [0, 0, 0, 0];
  const SS = 4;
  for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
    const px = (x + (sx + 0.5) / SS) / s, py = (y + (sy + 0.5) / SS) / s;
    let col = [0, 0, 0, 0];
    const r = 0.22, inX = Math.min(Math.max(px, r), 1 - r), inY = Math.min(Math.max(py, r), 1 - r);
    if (Math.hypot(px - inX, py - inY) <= r) col = [168, 18, 48, 255];
    const dx = px - 0.5, dy = py - 0.54, d = Math.hypot(dx, dy);
    let ang = Math.atan2(dx, -dy) * 180 / Math.PI; // 0 = up, clockwise
    const inRing = d > 0.25 && d < 0.35;
    const inSweep = ang >= -135 && ang <= 135;
    if (inRing && inSweep) col = [116, 10, 32, 255];
    if (inRing && ang >= -135 && ang <= 65) col = [255, 255, 255, 255];
    if (d < 0.07) col = [164, 178, 82, 255];
    acc = acc.map((v, i) => v + col[i]);
  }
  return acc.map((v) => Math.round(v / (SS * SS)));
}

// macOS app icon: the same tile inside the standard ~10% transparent margin
function macIcon(x, y, s) {
  const m = 0.1 * s, inner = s - 2 * m;
  if (x < m || y < m || x >= s - m || y >= s - m) return [0, 0, 0, 0];
  return gauge(x - m, y - m, inner);
}
// macOS menu-bar "template" icon: black ring + dot on transparent (macOS tints it)
function template(x, y, s) {
  let a = 0;
  const SS = 4;
  for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
    const px = (x + (sx + 0.5) / SS) / s, py = (y + (sy + 0.5) / SS) / s;
    const dx = px - 0.5, dy = py - 0.54, d = Math.hypot(dx, dy);
    const ang = Math.atan2(dx, -dy) * 180 / Math.PI;
    if ((d > 0.3 && d < 0.44 && ang >= -135 && ang <= 135) || d < 0.1) a += 255;
  }
  return [0, 0, 0, Math.round(a / (SS * SS))];
}

const out = path.join(__dirname, '..', 'build');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon.png'), png(256, gauge));
fs.writeFileSync(path.join(out, 'tray.png'), png(32, gauge));
fs.writeFileSync(path.join(out, 'icon-mac.png'), png(1024, macIcon));
fs.writeFileSync(path.join(out, 'trayTemplate.png'), png(16, template));
fs.writeFileSync(path.join(out, 'trayTemplate@2x.png'), png(32, template));
// macOS .icns built from PNG images (ic07=128, ic08=256, ic09=512, ic10=1024)
{
  const parts = [['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(([type, size]) => {
    const data = size === 1024 ? fs.readFileSync(path.join(out, 'icon-mac.png')) : png(size, macIcon);
    const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([h, data]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8); head.write('icns', 0, 'ascii'); head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(path.join(out, 'icon.icns'), Buffer.concat([head, body]));
}
console.log('icons written to', out);
