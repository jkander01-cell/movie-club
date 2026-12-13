// Shared helpers for the API routes.
// Files in /api that start with "_" are not turned into routes by Vercel.
import crypto from 'node:crypto';

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const K = {
  meta: 'mc:meta',     // string: JSON { theme, members: [names in turn order], turn: index }
  round: 'mc:round',   // string: JSON { picker, options: [movie], openedAt }
  votes: 'mc:votes',   // hash: voter slug -> JSON { name, choice: option index, at }
  picks: 'mc:picks',   // list: newest pick first, JSON
  watch: 'mc:watch',   // hash: member slug -> JSON { name, movies: [] }
  letterboxd: 'mc:letterboxd', // hash: member slug -> Letterboxd username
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
  const meta = { theme: '', members: [], turn: 0, ...m };
  if (!Array.isArray(meta.members)) meta.members = [];
  meta.turn = meta.members.length ? ((Number(meta.turn) || 0) % meta.members.length + meta.members.length) % meta.members.length : 0;
  return meta;
}

export function picker(meta) {
  return meta.members.length ? meta.members[meta.turn] : '';
}

export function parseRound(raw) {
  try { const r = raw ? JSON.parse(raw) : null; return r && Array.isArray(r.options) ? r : null; } catch { return null; }
}

// Count votes per option. Ties are broken at random.
export function tally(round, voteEntries) {
  const counts = round.options.map(() => 0);
  for (const [, v] of voteEntries) if (counts[v.choice] !== undefined) counts[v.choice] += 1;
  const top = Math.max(...counts);
  const leaders = counts.map((c, i) => (c === top ? i : -1)).filter((i) => i >= 0);
  return { counts, winner: leaders[randomIndex(leaders.length)], tie: leaders.length > 1 };
}

// Close voting: record the winner, pass the turn to the next person, clear the round.
export async function finalize() {
  const [metaRaw, roundRaw, votesFlat] = await pipeline([['GET', K.meta], ['GET', K.round], ['HGETALL', K.votes]]);
  const meta = parseMeta(metaRaw);
  const round = parseRound(roundRaw);
  if (!round || !round.options.length) throw new Error('There are no options to vote on yet.');
  const votes = hashEntries(votesFlat);
  const { counts, winner, tie } = tally(round, votes);
  const pick = {
    ...round.options[winner],
    by: round.picker,
    theme: meta.theme || '',
    votes: counts[winner],
    totalVotes: votes.length,
    options: round.options.map((o, i) => ({ title: o.title, year: o.year, why: o.why || '', votes: counts[i] })),
    tie,
    at: Date.now(),
  };
  if (meta.members.length) meta.turn = (meta.turn + 1) % meta.members.length;
  await pipeline([
    ['LPUSH', K.picks, JSON.stringify(pick)],
    ['SET', K.meta, JSON.stringify(meta)],
    ['DEL', K.round],
    ['DEL', K.votes],
  ]);
  return pick;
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

export const REGION = (process.env.WATCH_REGION || 'US').toUpperCase();

// GET from TMDB with either a v3 API key or a v4 read token in TMDB_API_KEY
export async function tmdb(path) {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw Object.assign(new Error('TMDB_API_KEY is not set in Vercel.'), { status: 500 });
  const url = new URL('https://api.themoviedb.org/3' + path);
  const headers = { Accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);
  const r = await fetch(url, { headers });
  if (!r.ok) throw Object.assign(new Error(`TMDB said ${r.status}`), { status: r.status });
  return r.json();
}
