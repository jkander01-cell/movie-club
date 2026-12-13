// Shared helpers for the API routes.
// Lives in /server so Vercel doesn't count it as a function.
import crypto from 'node:crypto';

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const K = {
  meta: 'mc:meta',     // string: JSON { theme, members: [names in turn order], turn: index }
  round: 'mc:round',   // string: JSON { picker, options: [movie], openedAt }
  votes: 'mc:votes',   // hash: voter slug -> JSON { name, choice: option index, at }
  dates: 'mc:dates',   // string: JSON { dates: ['YYYY-MM-DDTHH:MM' in the club's time zone], setAt } — set by the organizer
  dateVotes: 'mc:datevotes', // hash: voter slug -> JSON { name, dates: [indexes that work], at }
  lock: 'mc:lock',     // short-lived lock so voting can't be closed twice at once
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
  for (const [, v] of voteEntries) if (v.choice != null && counts[v.choice] !== undefined) counts[v.choice] += 1;
  const top = Math.max(...counts);
  const leaders = counts.map((c, i) => (c === top ? i : -1)).filter((i) => i >= 0);
  return { counts, winner: leaders[randomIndex(leaders.length)], tie: leaders.length > 1 };
}

// Date votes: each person marks every date that works. Most votes wins; ties go to the earliest date.
export function tallyDates(dates, voteEntries) {
  dates = Array.isArray(dates) ? dates : [];
  const counts = dates.map(() => 0);
  for (const [, v] of voteEntries) for (const i of v.dates || []) if (counts[i] !== undefined) counts[i] += 1;
  if (!dates.length) return { counts, winner: -1 };
  const top = Math.max(...counts);
  return { counts, winner: counts.indexOf(top) };
}

export function parseDates(raw) {
  try { const d = raw ? JSON.parse(raw) : null; return Array.isArray(d?.dates) ? d.dates : []; } catch { return []; }
}

// ---- time: dates are stored as wall-clock times in the club's time zone ----
export const TZ = process.env.CLUB_TIMEZONE || 'America/New_York';

// "now" as 'YYYY-MM-DDTHH:MM' in the club's time zone
export function nowLocal() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// Voting closes at 11:59 PM, 7 days before the earliest proposed date.
export const DEADLINE_DAYS = 7;
export function deadlineFor(dates) {
  if (!dates || !dates.length) return '';
  const first = [...dates].sort()[0];
  const d = new Date(first.slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - DEADLINE_DAYS);
  return d.toISOString().slice(0, 10) + 'T23:59';
}
export const pastDeadline = (dates) => { const dl = deadlineFor(dates); return !!dl && nowLocal() > dl; };

// Has everyone in the club voted on the movie, and on the dates if there are any?
export function everyoneVoted(meta, votes, dateVotes, dates) {
  if (!meta.members.length) return false;
  return meta.members.every((m) => {
    const k = slug(m);
    const v = votes.get(k);
    if (!v || v.choice == null) return false;
    return !dates.length || dateVotes.has(k);
  });
}

// Close voting: record the winner, pass the turn to the next person, clear the round.
export async function finalize() {
  // only one request gets to close voting
  const got = await redis('SET', K.lock, '1', 'NX', 'EX', '20');
  if (got !== 'OK') return null;
  try {
    return await doFinalize();
  } finally {
    await redis('DEL', K.lock);
  }
}

async function doFinalize() {
  const [metaRaw, roundRaw, votesFlat, datesRaw, dateVotesFlat] = await pipeline([
    ['GET', K.meta], ['GET', K.round], ['HGETALL', K.votes], ['GET', K.dates], ['HGETALL', K.dateVotes],
  ]);
  const meta = parseMeta(metaRaw);
  const round = parseRound(roundRaw);
  if (!round || !round.options.length) throw new Error('There are no options to vote on yet.');
  const votes = hashEntries(votesFlat);
  const dates = parseDates(datesRaw);
  const { counts, winner, tie } = tally(round, votes);
  const dt = tallyDates(dates, hashEntries(dateVotesFlat));
  const pick = {
    ...round.options[winner],
    by: round.picker,
    theme: meta.theme || '',
    votes: counts[winner],
    totalVotes: votes.filter(([, v]) => v.choice != null).length,
    date: dt.winner >= 0 ? dates[dt.winner] : '',
    dateVotes: dt.winner >= 0 ? dt.counts[dt.winner] : 0,
    dates: dates.map((d, i) => ({ date: d, votes: dt.counts[i] })),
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
    ['DEL', K.dates],
    ['DEL', K.dateVotes],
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
export const SHOWTIMES_ZIP = String(process.env.SHOWTIMES_ZIP || '11217').replace(/[^0-9A-Za-z ]/g, '').slice(0, 10);

const norm = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&amp;/g, '&').replace(/&[a-z]+;|&#\d+;/g, '').replace(/[‘’']/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

// What's at BAM, read from the public film page (bam.org/film). Each film there is a link like
// /film/2026/paper-tiger whose text reads "Film Paper Tiger Now Playing ...".
// Cached for a few hours per server instance.
let bamCache = { at: 0, films: [] };
export async function bamFilms() {
  if (Date.now() - bamCache.at < 3 * 3600 * 1000) return bamCache.films;
  try {
    const r = await fetch('https://www.bam.org/film', { headers: { 'User-Agent': 'our-cool-ass-movie-club (majordudemedia.com)', Accept: 'text/html' } });
    if (!r.ok) throw new Error(String(r.status));
    const html = await r.text();
    const bySlug = new Map();
    for (const m of html.matchAll(/<a[^>]+href="([^"]*\/film\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = m[1].startsWith('http') ? m[1] : 'https://www.bam.org' + m[1];
      const slugPart = href.replace(/\/+$/, '').split('/').pop();
      const label = norm(m[2].replace(/<[^>]+>/g, ' '));
      const f = bySlug.get(href) || { url: href, slug: slugPart.replace(/-/g, ' '), labels: [] };
      if (label) f.labels.push(label);
      bySlug.set(href, f);
    }
    bamCache = { at: Date.now(), films: [...bySlug.values()] };
  } catch {
    bamCache = { at: Date.now() - 2.5 * 3600 * 1000, films: [] }; // try again in ~30 min
  }
  return bamCache.films;
}

// Is this title playing at BAM now? Matches the film's link address or the start of its listing text.
export async function atBam(title) {
  const t = norm(title);
  if (t.length < 2) return null;
  const films = await bamFilms();
  const hit = films.find((f) => f.slug === t || f.labels.some((l) => l === t || l.startsWith(`film ${t} `) || l === `film ${t}`));
  // the page also lists earlier films from the year, so only count ones marked "Now Playing"
  if (!hit || !hit.labels.some((l) => l.includes(' now playing'))) return null;
  return { url: hit.url, nowPlaying: true };
}

export function showtimeLinks(title, year) {
  const q = encodeURIComponent(`${title} showtimes near ${SHOWTIMES_ZIP}`);
  return {
    zip: SHOWTIMES_ZIP,
    google: `https://www.google.com/search?q=${q}`,
    fandango: `https://www.fandango.com/${encodeURIComponent(SHOWTIMES_ZIP)}_movietimes`,
  };
}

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
