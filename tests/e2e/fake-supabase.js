// A stand-in for the Supabase REST and Auth APIs, answered inside the browser test.
// `offline = true` makes every request fail the way a phone without signal does.
import { buildSeed } from '../../src/lib/seed.js';

export const CLOUD_URL = 'http://localhost:4174';
const API = 'http://fake-supabase.test';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (email) =>
  `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: email, email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })}.sig`;

export async function fakeSupabase(context, lang = 'ru') {
  const db = buildSeed(lang);
  const server = { db, offline: false, writes: [] };
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await context.route(`${API}/**`, async (route) => {
    if (server.offline) return route.abort('internetdisconnected');
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/auth/v1/token') {
      const { email } = req.postDataJSON();
      const user = db.users.find((u) => u.email === email);
      if (!user) return json(route, { error: 'invalid_grant', error_description: 'Invalid login credentials' }, 400);
      const now = Math.floor(Date.now() / 1000);
      return json(route, {
        access_token: token(email), token_type: 'bearer', expires_in: 86400, expires_at: now + 86400, refresh_token: 'refresh',
        user: { id: user.id, aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
      });
    }
    if (url.pathname.startsWith('/auth/')) return route.fulfill({ status: 204 });
    const m = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
    if (!m) return route.fulfill({ status: 404 });
    const table = m[1];
    const rows = (db[table] ||= []);
    const id = (url.searchParams.get('id') || '').replace(/^eq\./, '');
    const method = req.method();
    if (method === 'GET') return json(route, rows);
    if (method === 'POST') {
      const body = req.postDataJSON();
      for (const r of Array.isArray(body) ? body : [body]) {
        if (rows.some((x) => x.id === r.id)) return json(route, { code: '23505', message: 'duplicate key value' }, 409);
        rows.push(r);
        server.writes.push({ method, table, id: r.id });
      }
      return route.fulfill({ status: 201 });
    }
    if (method === 'PATCH') {
      const patch = req.postDataJSON();
      db[table] = rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
      server.writes.push({ method, table, id });
      return route.fulfill({ status: 204 });
    }
    if (method === 'DELETE') {
      db[table] = rows.filter((r) => r.id !== id);
      server.writes.push({ method, table, id });
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ status: 405 });
  });
  return server;
}
