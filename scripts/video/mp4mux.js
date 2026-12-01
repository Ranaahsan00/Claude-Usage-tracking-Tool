'use strict';
// Minimal MP4 writer for WebCodecs output (H.264 "avc" + AAC), no re-encoding.
// mux({ video: { width, height, timescale, description, samples: [{ data, dur, key, cto }] },
//       audio: { sampleRate, channels, description, samples: [{ data, dur }] } }) → Buffer
const u8 = (n) => Buffer.from([n & 0xff]);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n & 0xffff); return b; };
const i16 = (n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const zeros = (n) => Buffer.alloc(n);
const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };
const full = (type, v, flags, ...parts) => box(type, u32(((v & 0xff) << 24) | (flags & 0xffffff)), ...parts);
const MATRIX = Buffer.concat([0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32));
const MOVIE_TS = 1000;

function desc(tag, body) { // MPEG-4 descriptor with 4-byte length
  const n = body.length;
  return Buffer.concat([u8(tag), Buffer.from([0x80 | ((n >> 21) & 0x7f), 0x80 | ((n >> 14) & 0x7f), 0x80 | ((n >> 7) & 0x7f), n & 0x7f]), body]);
}

function sampleEntry(t) {
  if (t.kind === 'vide') {
    return box('avc1', zeros(6), u16(1), u16(0), u16(0), zeros(12), u16(t.width), u16(t.height),
      u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x0018), i16(-1),
      box('avcC', Buffer.from(t.description)));
  }
  const asc = Buffer.from(t.description);
  const bitrate = Math.round(t.bytes * 8 / (t.total / t.timescale));
  const esds = full('esds', 0, 0, desc(3, Buffer.concat([u16(1), u8(0),
    desc(4, Buffer.concat([u8(0x40), u8(0x15), Buffer.from([0, 0, 0]), u32(bitrate), u32(bitrate), desc(5, asc)])),
    desc(6, u8(2))])));
  return box('mp4a', zeros(6), u16(1), zeros(8), u16(t.channels), u16(16), u16(0), u16(0), u32(t.sampleRate * 65536), esds);
}

function runs(values) { const out = []; for (const v of values) { const l = out[out.length - 1]; if (l && l[1] === v) l[0]++; else out.push([1, v]); } return out; }

function stbl(t, offsets, use64) {
  const parts = [full('stsd', 0, 0, u32(1), sampleEntry(t))];
  const st = runs(t.samples.map((s) => s.dur));
  parts.push(full('stts', 0, 0, u32(st.length), ...st.flatMap(([c, d]) => [u32(c), u32(d)])));
  if (t.samples.some((s) => s.cto)) {
    const ct = runs(t.samples.map((s) => s.cto || 0));
    parts.push(full('ctts', 1, 0, u32(ct.length), ...ct.flatMap(([c, o]) => [u32(c), u32(o)])));
  }
  if (t.kind === 'vide') {
    const sync = []; t.samples.forEach((s, i) => { if (s.key) sync.push(i + 1); });
    parts.push(full('stss', 0, 0, u32(sync.length), ...sync.map(u32)));
  }
  parts.push(full('stsz', 0, 0, u32(0), u32(t.samples.length), ...t.samples.map((s) => u32(s.data.length))));
  parts.push(full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)));
  parts.push(use64 ? full('co64', 0, 0, u32(offsets.length), ...offsets.map(u64)) : full('stco', 0, 0, u32(offsets.length), ...offsets.map(u32)));
  return box('stbl', ...parts);
}

function trak(t, id, offsets, use64) {
  const durMovie = Math.round((t.total / t.timescale) * MOVIE_TS);
  const vid = t.kind === 'vide';
  const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(durMovie), zeros(8), i16(0), i16(0), u16(vid ? 0 : 0x0100), u16(0), MATRIX,
    u32(vid ? t.width * 65536 : 0), u32(vid ? t.height * 65536 : 0));
  const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(t.timescale), u32(t.total), u16(0x55c4), u16(0));
  const hdlr = full('hdlr', 0, 0, u32(0), Buffer.from(t.kind, 'latin1'), zeros(12), Buffer.from(vid ? 'VideoHandler\0' : 'SoundHandler\0', 'latin1'));
  const mh = vid ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4));
  const dinf = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
  return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', mh, dinf, stbl(t, offsets, use64))));
}

function mux({ video, audio }) {
  const tracks = [];
  if (video) tracks.push({ kind: 'vide', ...video });
  if (audio) tracks.push({ kind: 'soun', ...audio });
  for (const t of tracks) {
    t.total = t.samples.reduce((a, s) => a + s.dur, 0);
    t.bytes = t.samples.reduce((a, s) => a + s.data.length, 0);
    let acc = 0; for (const s of t.samples) { s.time = acc / t.timescale; acc += s.dur; }
  }
  const totalBytes = tracks.reduce((a, t) => a + t.bytes, 0);
  const use64 = totalBytes > 0xf0000000;
  // interleave samples by time so players can stream it
  const order = tracks.flatMap((t) => t.samples.map((s) => ({ t, s }))).sort((a, b) => a.s.time - b.s.time || (a.t.kind === 'vide' ? -1 : 1));
  const movieDur = Math.max(...tracks.map((t) => Math.round((t.total / t.timescale) * MOVIE_TS)));
  const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(MOVIE_TS), u32(movieDur), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(tracks.length + 1));
  const moov = (offs) => box('moov', mvhd, ...tracks.map((t, i) => trak(t, i + 1, offs(t), use64)));
  const ftyp = box('ftyp', Buffer.from('isom', 'latin1'), u32(0x200), Buffer.from('isomiso2avc1mp41', 'latin1'));
  const dummy = moov((t) => t.samples.map(() => 0));
  const hdr = use64 ? 16 : 8;
  let pos = ftyp.length + dummy.length + hdr;
  for (const o of order) { o.s.off = pos; pos += o.s.data.length; }
  const real = moov((t) => t.samples.map((s) => s.off));
  if (real.length !== dummy.length) throw new Error('moov size changed');
  const mdatHead = use64 ? Buffer.concat([u32(1), Buffer.from('mdat'), u64(totalBytes + 16)]) : Buffer.concat([u32(totalBytes + 8), Buffer.from('mdat')]);
  return Buffer.concat([ftyp, real, mdatHead, ...order.map((o) => o.s.data)]);
}

module.exports = { mux };
