// Shared helpers for the API routes.
// Files in /api that start with "_" are not turned into routes by Vercel.
import crypto from 'node:crypto';

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const K = {
  suggestions: 'mc:suggestions', // hash: member slug -> JSON suggestion
  picks: 'mc:picks',             // list: newest pick first, JSON
  meta: 'mc:meta',               // string: JSON { theme, size }
  watch: 'mc:watch',             // hash: member slug -> JSON { name, movies: [] }
};

function needDb() {
  if (!DB_URL || !DB_TOKEN) {
    throw new Error('Database is not connected. In Vercel, add Upstash Redis under Storage and redeploy.');
  }
}

// Run one Redis command through Upstash's REST API, e.g. redis('GET', 'key')
export async function redis(...cmd) {
  needDb();
  const r = await fetch(DB_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${DB_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

// Run several commands in one round trip. Returns an array of results.
export async function pipeline(cmds) {
  needDb();
  const r = await fetch(DB_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: `Bearer ${DB_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error(j.error || 'Database error');
  return j.map((x) => {
    if (x.error) throw new Error(x.error);
    return x.result;
  });
}

// HGETALL comes back as [field, value, field, value, ...]
export function hashEntries(flat) {
  const out = [];
  for (let i = 0; flat && i < flat.length; i += 2) {
    try { out.push([flat[i], JSON.parse(flat[i + 1])]); } catch { /* skip bad rows */ }
  }
  return out;
}

export function parseMeta(raw) {
  let m = {};
  try { m = raw ? JSON.parse(raw) : {}; } catch { m = {}; }
  return { theme: '', size: 6, ...m };
}

export function cleanName(n) {
  return String(n || '').trim().replace(/\s+/g, ' ').slice(0, 40);
}

export function slug(n) {
  return cleanName(n).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

export function cleanMovie(m) {
  if (!m || !m.title) return null;
  return {
    id: Number(m.id) || null,
    title: String(m.title).trim().slice(0, 120),
    year: String(m.year || '').slice(0, 4),
    poster: typeof m.poster === 'string' && /^\/[\w.-]+$/.test(m.poster) ? m.poster : '',
  };
}

export function body(req) {
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return req.body || {};
}

export function send(res, status, data) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(data);
}

export function fail(res, err) {
  send(res, 500, { error: err?.message || 'Something went wrong' });
}

export function passcodeOk(given) {
  const real = process.env.ADMIN_PASSCODE;
  if (!real) return false;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

export function randomIndex(n) {
  return crypto.randomInt(n);
}
