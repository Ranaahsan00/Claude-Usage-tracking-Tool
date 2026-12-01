// Turns a fragmented MP4 (what Chromium's MediaRecorder writes) into a normal,
// "faststart" MP4 with a real duration and seek index — no re-encoding.
// Usage: node scripts/video/remux.mjs <in.mp4> <out.mp4>
import fs from 'node:fs';

const [, , IN, OUT] = process.argv;
const buf = fs.readFileSync(IN);

function parse(start, end) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p); const type = buf.toString('latin1', p + 4, p + 8); let hdr = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); hdr = 16; }
    if (size === 0) size = end - p;
    if (size < 8 || p + size > end) break;
    out.push({ type, p, size, hdr, body: p + hdr, end: p + size });
    p += size;
  }
  return out;
}
const kids = (b) => parse(b.body, b.end);
const find = (list, type) => list.find((x) => x.type === type);
const raw = (b) => buf.subarray(b.p, b.end);

// ---------------------------------------------------------------- read the movie header
const top = parse(0, buf.length);
const moov = find(top, 'moov');
const tracks = {};
for (const trak of kids(moov).filter((b) => b.type === 'trak')) {
  const tk = kids(trak);
  const tkhd = find(tk, 'tkhd');
  const ver = buf[tkhd.body];
  const id = buf.readUInt32BE(tkhd.body + (ver === 1 ? 20 : 12));
  const mdia = find(tk, 'mdia'); const md = kids(mdia);
  const mdhd = find(md, 'mdhd'); const mv = buf[mdhd.body];
  const timescale = buf.readUInt32BE(mdhd.body + (mv === 1 ? 20 : 12));
  const hdlr = find(md, 'hdlr'); const handler = buf.toString('latin1', hdlr.body + 8, hdlr.body + 12);
  const minf = find(md, 'minf'); const mi = kids(minf);
  const stbl = find(mi, 'stbl'); const stsd = find(kids(stbl), 'stsd');
  tracks[id] = { id, tkhd, mdhd, hdlr, handler, timescale, mediaHeader: mi.filter((b) => b.type !== 'stbl'), stsd, samples: [], def: {} };
}
const mvex = find(kids(moov), 'mvex');
if (mvex) for (const trex of kids(mvex).filter((b) => b.type === 'trex')) {
  const id = buf.readUInt32BE(trex.body + 4);
  if (tracks[id]) tracks[id].def = { dur: buf.readUInt32BE(trex.body + 12), size: buf.readUInt32BE(trex.body + 16), flags: buf.readUInt32BE(trex.body + 20) };
}

// ---------------------------------------------------------------- walk the fragments
for (const moof of top.filter((b) => b.type === 'moof')) {
  let prevEnd = moof.p;
  for (const traf of kids(moof).filter((b) => b.type === 'traf')) {
    const tf = kids(traf);
    const tfhd = find(tf, 'tfhd');
    const tff = buf.readUInt32BE(tfhd.body) & 0xffffff;
    const id = buf.readUInt32BE(tfhd.body + 4);
    const tr = tracks[id]; if (!tr) continue;
    let q = tfhd.body + 8, base = null;
    const d = { ...tr.def };
    if (tff & 0x1) { base = Number(buf.readBigUInt64BE(q)); q += 8; }
    if (tff & 0x2) q += 4;
    if (tff & 0x8) { d.dur = buf.readUInt32BE(q); q += 4; }
    if (tff & 0x10) { d.size = buf.readUInt32BE(q); q += 4; }
    if (tff & 0x20) { d.flags = buf.readUInt32BE(q); q += 4; }
    if (base === null) base = (tff & 0x20000) ? moof.p : prevEnd;
    for (const trun of tf.filter((b) => b.type === 'trun')) {
      const ver = buf[trun.body], f = buf.readUInt32BE(trun.body) & 0xffffff;
      const n = buf.readUInt32BE(trun.body + 4);
      let r = trun.body + 8, off = base, firstFlags = null;
      if (f & 0x1) { off = base + buf.readInt32BE(r); r += 4; }
      if (f & 0x4) { firstFlags = buf.readUInt32BE(r); r += 4; }
      for (let i = 0; i < n; i++) {
        const s = { dur: d.dur, size: d.size, flags: i === 0 && firstFlags !== null ? firstFlags : d.flags, cto: 0 };
        if (f & 0x100) { s.dur = buf.readUInt32BE(r); r += 4; }
        if (f & 0x200) { s.size = buf.readUInt32BE(r); r += 4; }
        if (f & 0x400) { s.flags = buf.readUInt32BE(r); r += 4; }
        if (f & 0x800) { s.cto = ver === 0 ? buf.readUInt32BE(r) : buf.readInt32BE(r); r += 4; }
        s.off = off; off += s.size;
        tr.samples.push(s);
      }
      prevEnd = off;
    }
  }
}

// ---------------------------------------------------------------- write a normal MP4
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };
const full = (type, v, flags, ...parts) => box(type, u32(((v & 0xff) << 24) | (flags & 0xffffff)), ...parts);

const list = Object.values(tracks).filter((t) => t.samples.length);
const MOVIE_TS = 1000;
for (const t of list) t.total = t.samples.reduce((a, s) => a + s.dur, 0);
const movieDur = Math.max(...list.map((t) => Math.round((t.total / t.timescale) * MOVIE_TS)));
const totalBytes = list.reduce((a, t) => a + t.samples.reduce((b, s) => b + s.size, 0), 0);
const use64 = totalBytes > 0xf0000000;

function patchDuration(b, isTkhd, value) {
  const copy = Buffer.from(raw(b));
  const v = copy[b.hdr];
  const at = b.hdr + 4 + (v === 1 ? (isTkhd ? 24 : 20) : (isTkhd ? 16 : 12));
  if (v === 1) copy.writeBigUInt64BE(BigInt(value), at); else copy.writeUInt32BE(value >>> 0, at);
  return copy;
}

function stbl(t, chunkOffsets) {
  const st = [];
  for (const s of t.samples) { const last = st[st.length - 1]; if (last && last[1] === s.dur) last[0]++; else st.push([1, s.dur]); }
  const parts = [raw(t.stsd), full('stts', 0, 0, u32(st.length), ...st.flatMap(([c, d]) => [u32(c), u32(d)]))];
  if (t.samples.some((s) => s.cto)) {
    const ct = [];
    for (const s of t.samples) { const last = ct[ct.length - 1]; if (last && last[1] === s.cto) last[0]++; else ct.push([1, s.cto]); }
    parts.push(full('ctts', t.samples.some((s) => s.cto < 0) ? 1 : 0, 0, u32(ct.length), ...ct.flatMap(([c, o]) => [u32(c), u32(o)])));
  }
  if (t.handler === 'vide') {
    const sync = []; t.samples.forEach((s, i) => { if (!(s.flags & 0x10000)) sync.push(i + 1); });
    if (sync.length < t.samples.length) parts.push(full('stss', 0, 0, u32(sync.length), ...sync.map(u32)));
  }
  parts.push(full('stsz', 0, 0, u32(0), u32(t.samples.length), ...t.samples.map((s) => u32(s.size))));
  parts.push(full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)));
  parts.push(use64 ? full('co64', 0, 0, u32(chunkOffsets.length), ...chunkOffsets.map(u64)) : full('stco', 0, 0, u32(chunkOffsets.length), ...chunkOffsets.map(u32)));
  return box('stbl', ...parts);
}

function buildMoov(offsetsFor) {
  // version 0 body: times, timescale, duration, rate, volume, reserved, matrix, pre_defined, next_track_ID
  const mvhd = Buffer.alloc(96);
  mvhd.writeUInt32BE(MOVIE_TS, 8); mvhd.writeUInt32BE(movieDur, 12); mvhd.writeUInt32BE(0x00010000, 16); mvhd.writeUInt16BE(0x0100, 20);
  [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].forEach((v, i) => mvhd.writeUInt32BE(v >>> 0, 32 + i * 4));
  mvhd.writeUInt32BE(Math.max(...list.map((t) => t.id)) + 1, 92);
  const traks = list.map((t) => box('trak',
    patchDuration(t.tkhd, true, Math.round((t.total / t.timescale) * MOVIE_TS)),
    box('mdia', patchDuration(t.mdhd, false, t.total), raw(t.hdlr),
      box('minf', ...t.mediaHeader.map(raw), stbl(t, offsetsFor(t))))));
  return box('moov', full('mvhd', 0, 0, mvhd), ...traks);
}

const ftyp = box('ftyp', Buffer.from('isom', 'latin1'), u32(0x200), Buffer.from('isomiso2avc1mp41', 'latin1'));
// interleave: write samples in time order so audio and video sit close together
for (const t of list) { let acc = 0; for (const s of t.samples) { s.time = acc / t.timescale; acc += s.dur; } }
const order = list.flatMap((t) => t.samples.map((s) => ({ t, s })));
order.sort((a, b) => a.s.time - b.s.time || (a.t.handler === 'vide' ? -1 : 1));
// first pass to learn the moov size, second with real offsets
const dummy = buildMoov((t) => t.samples.map(() => 0));
const mdatHdr = use64 ? 16 : 8;
let pos = ftyp.length + dummy.length + mdatHdr;
for (const o of order) { o.s.newOff = pos; pos += o.s.size; }
const moovBuf = buildMoov((t) => t.samples.map((s) => s.newOff));
if (moovBuf.length !== dummy.length) throw new Error('moov size changed');

const fd = fs.openSync(OUT, 'w');
fs.writeSync(fd, ftyp); fs.writeSync(fd, moovBuf);
const mdatSize = totalBytes + mdatHdr;
if (use64) fs.writeSync(fd, Buffer.concat([u32(1), Buffer.from('mdat'), u64(mdatSize)]));
else fs.writeSync(fd, Buffer.concat([u32(mdatSize), Buffer.from('mdat')]));
for (const o of order) fs.writeSync(fd, buf, o.s.off, o.s.size);
fs.closeSync(fd);
console.log('remuxed', list.map((t) => `${t.handler}: ${t.samples.length} samples, ${(t.total / t.timescale).toFixed(2)} s`).join(' | '), '→', OUT, (fs.statSync(OUT).size / 1048576).toFixed(1) + ' MB');
