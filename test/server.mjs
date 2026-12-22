// Local stand-in for Supabase: POST /rest/v1/rpc/<fn> as the "anon" role, realtime broadcast, and the app's own files.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import pg from 'pg'; import { WebSocketServer } from 'ws';
const root = path.resolve(import.meta.dirname, '..'), port = +process.env.PORT || 5600;
const conn = { host: '/var/tmp/fmpg', port: 5499, user: 'postgres', database: process.env.FMDB || 'fm' };
export let pool; export async function repool() { if (pool && !pool.ended) await pool.end(); pool = new pg.Pool({ ...conn, max: 8 }); pool.on('error', () => {}); } await repool();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
export async function rpc(fn, args = {}) {
  if (!/^fm_\w+$/.test(fn)) return { status: 404, body: {} };
  const c = await pool.connect(), k = Object.keys(args);
  try {
    await c.query('begin'); await c.query('set local role anon');
    const r = await c.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`)}) as r`, k.map(x => args[x]));
    await c.query('commit'); return { status: 200, body: r.rows[0].r };
  } catch (e) { await c.query('rollback'); return { status: 400, body: { code: e.code, message: e.message } }; } finally { c.release(); }
}
export function start() {
  const srv = http.createServer(async (q, s) => {
    const u = new URL(q.url, 'http://x');
    if (q.method === 'POST' && u.pathname.startsWith('/rest/v1/rpc/')) {
      let b = ''; for await (const d of q) b += d;
      const r = await rpc(u.pathname.slice(13), JSON.parse(b || '{}'));
      s.writeHead(r.status, { 'content-type': 'application/json' }); return s.end(JSON.stringify(r.body ?? null));
    }
    if (u.pathname === '/config.js') { s.writeHead(200, { 'content-type': 'text/javascript' }); return s.end(`export const SUPABASE_URL = location.origin, SUPABASE_KEY = 'local';`); }
    const f = path.join(root, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname));
    if (!f.startsWith(root) || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); s.end(fs.readFileSync(f));
  });
  const wss = new WebSocketServer({ server: srv, path: '/realtime/v1/websocket' }), topics = new Map();
  wss.on('connection', w => w.on('message', m => { const d = JSON.parse(m);
    if (d.event === 'phx_join') topics.set(w, d.topic);
    w.send(JSON.stringify({ topic: d.topic, event: 'phx_reply', ref: d.ref, payload: { status: 'ok', response: {} } })); }));
  wss.on('connection', w => w.on('close', () => topics.delete(w)));
  const l = new pg.Client(conn); l.on('error', () => {});
  l.connect().then(() => l.query('listen rt'));
  l.on('notification', n => { const d = JSON.parse(n.payload);
    for (const [w, t] of topics) if (t === 'realtime:' + d.topic) w.send(JSON.stringify({ topic: t, event: 'broadcast', ref: null, payload: { type: 'broadcast', event: d.event, payload: d.payload } })); });
  return new Promise(r => srv.listen(port, () => r({ url: 'http://localhost:' + port, stop: () => { srv.close(); srv.closeAllConnections(); wss.close(); l.end(); pool.end(); } })));
}
if (process.argv[1] === import.meta.filename) console.log((await start()).url);
