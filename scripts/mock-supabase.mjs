// Local imitation of Supabase (PGlite Postgres + PostgREST rpc + password auth)
// for testing without an account. Standalone: node scripts/mock-supabase.mjs
// Admin login: owner@test.local / pw   ·   key: eyJ-test-anon-key
import { PGlite } from '@electric-sql/pglite';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ADMIN = '11111111-1111-1111-1111-111111111111';
export const NOBODY = '22222222-2222-2222-2222-222222222222';
export const KEY = 'eyJ-test-anon-key';

export async function startMock(port = 0) {
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin; create role authenticated nologin;
    grant usage on schema public, auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
  `);
  await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8'));
  await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8')); // idempotent?
  console.log('schema applied twice (idempotent)');
  
  await db.exec(`insert into auth.users values ('${ADMIN}', 'owner@test.local'), ('${NOBODY}', 'staff@test.local');
                 insert into public.admins (user_id) values ('${ADMIN}');`);
  
  // ---- PostgREST / GoTrue imitation ------------------------------------------
  let q = Promise.resolve();
  const serial = (fn) => (q = q.then(fn, fn));
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => serial(async () => {
      const url = new URL(req.url, 'http://x');
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (!req.headers.apikey) return send(401, { message: 'No API key' });
      try {
        if (url.pathname === '/auth/v1/token') {
          const b = JSON.parse(body || '{}');
          const uid = b.email === 'owner@test.local' ? ADMIN : b.email === 'staff@test.local' ? NOBODY : b.refresh_token ? b.refresh_token.slice(2) : null;
          if (!uid || (b.password !== undefined && b.password !== 'pw')) return send(400, { error_description: 'Invalid login credentials' });
          return send(200, { access_token: 'tk' + uid, refresh_token: 'rt' + uid, expires_in: 3600, user: { email: b.email } });
        }
        if (url.pathname === '/auth/v1/logout') return send(204, {});
        const m = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
        if (!m) return send(404, { message: 'not found' });
        const args = JSON.parse(body || '{}');
        const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
        const uid = bearer.startsWith('tk') ? bearer.slice(2) : '';
        const role = uid ? 'authenticated' : 'anon';
        const keys = Object.keys(args);
        const vals = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
        const sql = `select public.${m[1]}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
        const r = await db.transaction(async (tx) => {
          await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
          await tx.exec(`set local role ${role}`);
          return tx.query(sql, vals);
        });
        return send(200, r.rows[0].r);
      } catch (e) {
        return send(e.code === '42501' || /permission denied/.test(e.message) ? 403 : 400, { message: e.message, code: e.code });
      }
    }));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const URL_ = `http://127.0.0.1:${server.address().port}`;
  console.log('mock Supabase on', URL_);
  
    return { db, server, url: URL_ };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const m = await startMock(Number(process.env.PORT) || 54321);
  console.log('mock Supabase ready', m.url);
}
