// Tiny archive writers/readers with real Unix permissions and symlinks, so
// Linux and macOS packages can be produced on Windows (no external tools).
//   tar (ustar + pax for long names), ar (for .deb), zip (read + write, Unix attrs)
import fs from 'node:fs';
import zlib from 'node:zlib';

// ---------------------------------------------------------------- tar
function octal(n, len) { return n.toString(8).padStart(len - 1, '0') + '\0'; }
function tarHeader({ name, size = 0, mode = 0o644, type = '0', linkname = '', mtime }) {
  const h = Buffer.alloc(512);
  const write = (str, off, len) => Buffer.from(str, 'utf8').copy(h, off, 0, len);
  let prefix = '', nm = name;
  if (Buffer.byteLength(name) > 100) {
    const i = name.lastIndexOf('/', 154);
    if (i > 0 && Buffer.byteLength(name.slice(i + 1)) <= 100) { prefix = name.slice(0, i); nm = name.slice(i + 1); }
  }
  write(nm, 0, 100); write(octal(mode, 8), 100, 8); write(octal(0, 8), 108, 8); write(octal(0, 8), 116, 8);
  write(octal(size, 12), 124, 12); write(octal(mtime, 12), 136, 12); h.fill(0x20, 148, 156);
  write(type, 156, 1); write(linkname, 157, 100); write('ustar\0', 257, 6); write('00', 263, 2);
  write('root', 265, 32); write('root', 297, 32); write(prefix, 345, 155);
  let sum = 0; for (const b of h) sum += b;
  write(octal(sum, 7) + ' ', 148, 8);
  return h;
}
function pax(records, mtime) {
  const body = Buffer.from(Object.entries(records).map(([k, v]) => {
    const rest = ` ${k}=${v}\n`;
    let len = Buffer.byteLength(rest) + 1;
    while (String(len).length + Buffer.byteLength(rest) !== len) len = String(len).length + Buffer.byteLength(rest);
    return len + rest;
  }).join(''));
  return [tarHeader({ name: 'PaxHeader', size: body.length, type: 'x', mtime }), body, Buffer.alloc((512 - (body.length % 512)) % 512)];
}
export class TarWriter {
  constructor() { this.chunks = []; this.mtime = Math.floor(Date.now() / 1000); }
  _hdr(e) {
    const needPax = Buffer.byteLength(e.name) > 100 && !(e.name.lastIndexOf('/', 154) > 0 && Buffer.byteLength(e.name.slice(e.name.lastIndexOf('/', 154) + 1)) <= 100);
    if (needPax || Buffer.byteLength(e.linkname || '') > 100) {
      this.chunks.push(...pax({ path: e.name, ...(e.linkname ? { linkpath: e.linkname } : {}) }, this.mtime));
    }
    this.chunks.push(tarHeader({ ...e, name: e.name.slice(0, 255), linkname: (e.linkname || '').slice(0, 100), mtime: this.mtime }));
  }
  dir(name, mode = 0o755) { this._hdr({ name: name.replace(/\/?$/, '/'), mode, type: '5' }); }
  file(name, data, mode = 0o644) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    this._hdr({ name, size: buf.length, mode, type: '0' });
    this.chunks.push(buf, Buffer.alloc((512 - (buf.length % 512)) % 512));
  }
  symlink(name, target) { this._hdr({ name, mode: 0o777, type: '2', linkname: target }); }
  buffer() { return Buffer.concat([...this.chunks, Buffer.alloc(1024)]); }
  gz() { return zlib.gzipSync(this.buffer(), { level: 9 }); }
}

// ---------------------------------------------------------------- ar (.deb)
export function arArchive(members) {
  const parts = [Buffer.from('!<arch>\n')];
  const now = String(Math.floor(Date.now() / 1000));
  for (const { name, data } of members) {
    const h = Buffer.alloc(60, 0x20);
    h.write(name, 0); h.write(now, 16); h.write('0', 28); h.write('0', 34); h.write('100644', 40);
    h.write(String(data.length), 48); h.write('`\n', 58);
    parts.push(h, data);
    if (data.length % 2) parts.push(Buffer.from('\n'));
  }
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------- zip read
export function readZip(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip: ' + file);
  let count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOff === 0xffffffff) {           // zip64
    const loc = eocd - 20;
    if (buf.readUInt32LE(loc) !== 0x07064b50) throw new Error('zip64 locator missing');
    const z64 = Number(buf.readBigUInt64LE(loc + 8));
    count = Number(buf.readBigUInt64LE(z64 + 32)); cdOff = Number(buf.readBigUInt64LE(z64 + 48));
  }
  const entries = [];
  let p = cdOff;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    let csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const ext = buf.readUInt32LE(p + 38);
    let loff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    // zip64 extra field
    let x = p + 46 + nlen; const xend = x + xlen;
    while (x + 4 <= xend) {
      const id = buf.readUInt16LE(x), sz = buf.readUInt16LE(x + 2);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (loff === 0xffffffff) { loff = Number(buf.readBigUInt64LE(q)); q += 8; }
      }
      x += 4 + sz;
    }
    const mode = (ext >>> 16) & 0xffff;
    entries.push({
      name, mode, dir: name.endsWith('/'), symlink: (mode & 0o170000) === 0o120000,
      data() {
        const ln = buf.readUInt16LE(loff + 26), lx = buf.readUInt16LE(loff + 28);
        const raw = buf.subarray(loff + 30 + ln + lx, loff + 30 + ln + lx + csize);
        return method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
      },
    });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}

// ---------------------------------------------------------------- zip write (streams to disk)
function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}
export class ZipWriter {
  constructor(file) { this.fd = fs.openSync(file, 'w'); this.off = 0; this.cd = []; this.t = dosTime(new Date()); }
  _write(b) { fs.writeSync(this.fd, b); this.off += b.length; }
  add(name, data, { mode = 0o644, symlink = false, dir = false } = {}) {
    const raw = dir ? Buffer.alloc(0) : Buffer.isBuffer(data) ? data : Buffer.from(data);
    const store = dir || symlink || raw.length < 64;
    const comp = store ? raw : zlib.deflateRawSync(raw, { level: 9 });
    const crc = zlib.crc32(raw) >>> 0;
    const nameB = Buffer.from(dir ? name.replace(/\/?$/, '/') : name, 'utf8');
    const method = store ? 0 : 8;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(this.t.time, 10); lh.writeUInt16LE(this.t.date, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nameB.length, 26); lh.writeUInt16LE(0, 28);
    const at = this.off;
    if (at > 0xfffffff0) throw new Error('zip too large');
    this._write(lh); this._write(nameB); this._write(comp);
    const unixMode = (dir ? 0o040000 : symlink ? 0o120000 : 0o100000) | (mode & 0o7777);
    this.cd.push({ nameB, method, crc, csize: comp.length, usize: raw.length, at, ext: ((unixMode << 16) | (dir ? 0x10 : 0)) >>> 0 });
  }
  close() {
    const start = this.off;
    for (const e of this.cd) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE((3 << 8) | 20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(e.method, 10); h.writeUInt16LE(this.t.time, 12); h.writeUInt16LE(this.t.date, 14); h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.csize, 20); h.writeUInt32LE(e.usize, 24); h.writeUInt16LE(e.nameB.length, 28);
      h.writeUInt32LE(e.ext, 38); h.writeUInt32LE(e.at, 42);
      this._write(h); this._write(e.nameB);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(this.cd.length, 8); end.writeUInt16LE(this.cd.length, 10);
    end.writeUInt32LE(this.off - start, 12); end.writeUInt32LE(start, 16);
    this._write(end);
    fs.closeSync(this.fd);
  }
}

// walk a directory → [{ rel, abs, isDir, isLink }]
export function walk(root, base = '') {
  const out = [];
  for (const d of fs.readdirSync(root + (base ? '/' + base : ''), { withFileTypes: true })) {
    const rel = base ? base + '/' + d.name : d.name;
    const abs = root + '/' + rel;
    if (d.isDirectory()) { out.push({ rel, abs, isDir: true }); out.push(...walk(root, rel)); }
    else out.push({ rel, abs, isDir: false });
  }
  return out;
}
