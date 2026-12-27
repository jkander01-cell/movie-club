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
  recs: 'mc:recs',     // hash: member slug -> JSON { name, movies: [{ ...movie, why }] } (recommendation months)
  recChoices: 'mc:recchoices', // hash: member slug -> JSON { name, movie, fromKey, fromName, why, at }
  reviews: 'mc:reviews', // hash: '<pick at>|<member slug>' -> JSON { name, watched, stars, pace, ending, feel: [], rewatch, take, at }
  quizzes: 'mc:quizzes',   // hash: pick at -> JSON quiz { status, questions, deepCut, source, model }
  quizPlays: 'mc:quizplays', // hash: '<pick at>|<member slug>' -> JSON play { answers, deep, done, ... }
  outings: 'mc:outings', // hash: BAM screening id -> JSON { film, filmUrl, start, ticket, venue, people: [{ key, name }] }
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

// How each month's movie is chosen:
//   random     the site draws from everyone's watchlists (a random person, then a random movie of theirs)
//   recommend  everyone recommends movies they love; each person picks one of someone else's to watch
//   vote       the person whose turn it is offers 1 to 3 movies and everyone votes
// Random and recommend alternate on their own; the organizer can switch any month to vote.
export const MODES = ['random', 'recommend', 'vote'];
export function advanceMode(meta, closed) {
  if (closed === 'random') meta.mode = 'recommend';
  else if (closed === 'recommend') meta.mode = 'random';
  else meta.mode = meta.altNext || 'random';
  meta.altNext = meta.mode === 'random' ? 'recommend' : 'random';
}

export function parseMeta(raw) {
  let m = {};
  try { m = raw ? JSON.parse(raw) : {}; } catch { m = {}; }
  const meta = { theme: '', members: [], turn: 0, mode: 'random', altNext: 'recommend', ...m };
  if (!Array.isArray(meta.members)) meta.members = [];
  if (!MODES.includes(meta.mode)) meta.mode = 'random';
  if (!['random', 'recommend'].includes(meta.altNext)) meta.altNext = meta.mode === 'recommend' ? 'random' : 'recommend';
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
export function everyoneVoted(meta, votes, dateVotes, dates, extra = {}) {
  if (!meta.members.length) return false;
  if (meta.mode === 'random' && !extra.round) return false;
  return meta.members.every((m) => {
    const k = slug(m);
    if (meta.mode === 'vote') { const v = votes.get(k); if (!v || v.choice == null) return false; }
    if (meta.mode === 'recommend' && !(extra.choices && extra.choices.has(k))) return false;
    return !dates.length || dateVotes.has(k);
  });
}

// Is there something to close at the deadline?
export function cycleHasContent(meta, round, choicesCount) {
  if (meta.mode === 'recommend') return choicesCount > 0;
  return !!round;
}

// Read everything needed to decide whether the month can close, and close it if so.
export async function closeIfDone() {
  const [metaRaw, roundRaw, votesFlat, datesRaw, dvFlat, chFlat] = await pipeline([
    ['GET', K.meta], ['GET', K.round], ['HGETALL', K.votes], ['GET', K.dates], ['HGETALL', K.dateVotes], ['HGETALL', K.recChoices],
  ]);
  const meta = parseMeta(metaRaw);
  const round = parseRound(roundRaw);
  const dates = parseDates(datesRaw);
  const choices = new Map(hashEntries(chFlat));
  if (everyoneVoted(meta, new Map(hashEntries(votesFlat)), new Map(hashEntries(dvFlat)), dates, { round, choices })) return finalize();
  return null;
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
  const dates = parseDates(datesRaw);
  const dt = tallyDates(dates, hashEntries(dateVotesFlat));
  const when = {
    date: dt.winner >= 0 ? dates[dt.winner] : '',
    dateVotes: dt.winner >= 0 ? dt.counts[dt.winner] : 0,
    dates: dates.map((d, i) => ({ date: d, votes: dt.counts[i] })),
  };
  const closed = meta.mode;
  const extra = [];
  let pick;

  if (closed === 'random') {
    if (!round || !round.options.length) throw new Error('Nothing has been drawn yet.');
    const m = round.options[0];
    pick = { ...m, mode: 'random', by: round.drawnFrom || 'the hat', fromKey: round.drawnFromKey || '', drawnBy: round.drawnBy || '',
      theme: meta.theme || '', ...when, at: Date.now() };
    // it's no longer a "want to see": take it off every watchlist it was on
    for (const wk of round.drawnFromKeys || (round.drawnFromKey ? [round.drawnFromKey] : [])) {
      const raw = await redis('HGET', K.watch, wk);
      try {
        const w = JSON.parse(raw);
        w.movies = (w.movies || []).filter((x) => (m.id ? x.id !== m.id : x.title !== m.title));
        extra.push(w.movies.length ? ['HSET', K.watch, wk, JSON.stringify(w)] : ['HDEL', K.watch, wk]);
      } catch { /* no watchlist */ }
    }
  } else if (closed === 'recommend') {
    const choices = hashEntries(await redis('HGETALL', K.recChoices));
    if (!choices.length) throw new Error('No one has chosen a recommendation yet.');
    const assignments = choices.map(([key, c]) => ({ key, name: c.name, movie: c.movie, fromKey: c.fromKey, fromName: c.fromName, why: c.why || '' }));
    pick = { mode: 'recommend', title: 'Recommendation month', by: 'everyone', assignments, theme: meta.theme || '', ...when, at: Date.now() };
    // chosen recommendations are used up; the rest carry over to the next recommendation month
    const recs = hashEntries(await redis('HGETALL', K.recs));
    for (const [rk, rv] of recs) {
      const left = (rv.movies || []).filter((mv) => !assignments.some((a) => a.fromKey === rk && (a.movie.id ? a.movie.id === mv.id : a.movie.title === mv.title)));
      extra.push(left.length ? ['HSET', K.recs, rk, JSON.stringify({ ...rv, movies: left })] : ['HDEL', K.recs, rk]);
    }
    extra.push(['DEL', K.recChoices]);
  } else {
    if (!round || !round.options.length) throw new Error('There are no options to vote on yet.');
    const votes = hashEntries(votesFlat);
    const { counts, winner, tie } = tally(round, votes);
    pick = {
      mode: 'vote',
    ...round.options[winner],
    by: round.picker,
    theme: meta.theme || '',
    votes: counts[winner],
    totalVotes: votes.filter(([, v]) => v.choice != null).length,
    ...when,
    options: round.options.map((o, i) => ({ title: o.title, year: o.year, why: o.why || '', votes: counts[i] })),
    tie,
    at: Date.now(),
    };
    if (meta.members.length) meta.turn = (meta.turn + 1) % meta.members.length;
  }
  advanceMode(meta, closed);
  await pipeline([
    ...extra,
    ['LPUSH', K.picks, JSON.stringify(pick)],
    ['SET', K.meta, JSON.stringify(meta)],
    ['DEL', K.round],
    ['DEL', K.votes],
    ['DEL', K.dates],
    ['DEL', K.dateVotes],
  ]);
  return pick;
}

// ---------- the random-draw hat ----------
// Everyone gets an equal share of the hat, split across their watchlist. A movie on several
// watchlists collects a share from each person, then that total is multiplied by how many lists
// it's on, so shared movies are much more likely (2 lists: about 4x, 3 lists: about 9x).
const movieKey = (m) => (m.id ? `id:${m.id}` : `t:${String(m.title || '').toLowerCase().trim()}|${m.year || ''}`);
export function hatOdds(watchlists, members, picks) {
  const memberKeys = new Set((members || []).map(slug));
  const picked = new Set((picks || []).filter((p) => p.id).map((p) => `id:${p.id}`));
  const lists = watchlists
    .filter((w) => !memberKeys.size || memberKeys.has(w.key))
    .map((w) => ({ key: w.key, name: w.name, movies: (w.movies || []).filter((m) => !picked.has(movieKey(m))) }))
    .filter((w) => w.movies.length);
  const byMovie = new Map();
  for (const w of lists) {
    const share = 1 / w.movies.length;
    for (const m of w.movies) {
      const k = movieKey(m);
      const e = byMovie.get(k) || { movie: m, people: [], shares: 0 };
      if (!e.people.some((p) => p.key === w.key)) { e.people.push({ key: w.key, name: w.name }); e.shares += share; }
      byMovie.set(k, e);
    }
  }
  const entries = [...byMovie.values()].map((e) => ({ ...e, weight: e.shares * e.people.length }));
  const total = entries.reduce((t, e) => t + e.weight, 0) || 1;
  return entries.map((e) => ({ ...e, odds: e.weight / total })).sort((a, b) => b.odds - a.odds);
}
export function drawFromHat(entries) {
  // crypto-random pick, weighted by odds
  const r = randomIndex(1e9) / 1e9;
  let acc = 0;
  for (const e of entries) { acc += e.odds; if (r < acc) return e; }
  return entries[entries.length - 1];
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

// ---------- BAM ----------
// bam.org/film lists current and upcoming films as blocks like
//   <div class="productionblock" data-sort-title="Wild Horse Nine" ...> <a href="/film/2026/wild-horse-nine"> ...
//   <p class="bam-block-2x2-date">Now Playing</p>
// with a "Past events" heading before older films. Each film page carries schema.org Event data
// (JSON-LD) for every screening: start time, ticket link, price, availability and which BAM cinema.
// Results are cached for a while per server instance.
const BAM = 'https://www.bam.org';
const UA = { 'User-Agent': 'our-cool-ass-movie-club (majordudemedia.com)', Accept: 'text/html' };
const decodeHtml = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#0?39;|&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;/g, '—').replace(/&ndash;/g, '–')
  .replace(/&nbsp;/g, ' ').replace(/&[a-z]+;|&#\d+;/g, '').replace(/\s+/g, ' ').trim();

let bamListCache = { at: 0, films: [] };
export async function bamFilms() {
  if (Date.now() - bamListCache.at < 2 * 3600 * 1000) return bamListCache.films;
  try {
    const r = await fetch(BAM + '/film', { headers: UA });
    if (!r.ok) throw new Error(String(r.status));
    let html = await r.text();
    const past = html.indexOf('Past events');
    if (past > 0) html = html.slice(0, past);
    const films = html.split('class="productionblock"').slice(1).map((b) => {
      const href = (b.match(/href="([^"]*\/film\/[^"#?]+)"/) || [])[1] || '';
      const title = decodeHtml((b.match(/data-sort-title="([^"]*)"/) || [])[1] || (b.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1]);
      const status = decodeHtml((b.match(/bam-block-2x2-date">([\s\S]*?)<\/p>/) || [])[1]);
      const label = decodeHtml((b.match(/bam-block-2x2-label">([\s\S]*?)<\/div>/) || [])[1]);
      const img = (b.match(/<img src=['"]?([^ '">]+)/) || [])[1] || '';
      return {
        title,
        url: href ? (href.startsWith('http') ? href : BAM + href) : '',
        status,
        nowPlaying: /now playing/i.test(status),
        series: /series/i.test(label),
        image: img ? (img.startsWith('http') ? img : BAM + img) : '',
      };
    }).filter((f) => f.title && f.url);
    bamListCache = { at: Date.now(), films };
  } catch {
    bamListCache = { at: Date.now() - 1.5 * 3600 * 1000, films: bamListCache.films || [] }; // retry in ~30 min
  }
  return bamListCache.films;
}

const bamFilmCache = new Map();
export async function bamFilm(url) {
  const hit = bamFilmCache.get(url);
  if (hit && Date.now() - hit.at < 3600 * 1000) return hit.data;
  let data = { screenings: [], description: '', runtime: null, price: null };
  try {
    const r = await fetch(url, { headers: UA });
    if (!r.ok) throw new Error(String(r.status));
    const html = await r.text();
    const events = [];
    for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const j = JSON.parse(m[1]);
        const list = Array.isArray(j) ? j : (j.graph || j['@graph'] || [j]);
        events.push(...list.filter((e) => e && /Event$/.test(e['@type'] || '')));
      } catch { /* skip bad block */ }
    }
    const now = Date.now();
    data.screenings = events
      .filter((e) => e.startDate && Date.parse(e.startDate) > now && !/Cancelled|Postponed/i.test(e.eventStatus || ''))
      .map((e) => ({
        id: (String(e.offers?.url || '').match(/(\d+)\/?$/) || [])[1] || e.startDate,
        start: String(e.startDate).slice(0, 16),             // wall-clock time in New York, e.g. 2026-12-21T16:10
        ticket: e.offers?.url || url,
        price: Number(e.offers?.price) || null,
        soldOut: /SoldOut/i.test(e.offers?.availability || ''),
        venue: String(e.location?.name || '').replace(/^BAM Rose Cinemas at /, '').replace('Peter Jay Sharp Building', 'Peter Jay Sharp'),
      }))
      .sort((a, b) => a.start.localeCompare(b.start));
    data.description = decodeHtml(events[0]?.description || '');
    data.price = data.screenings[0]?.price || null;
    const rt = decodeHtml((html.match(/RUNNING TIME<\/h2>\s*<div[^>]*>([\s\S]*?)<\/div>/i) || [])[1]);
    data.runtime = Number((rt.match(/(\d+)\s*min/) || [])[1]) || null;
  } catch { /* leave empty */ }
  bamFilmCache.set(url, { at: Date.now(), data });
  return data;
}

// Is this title playing at BAM now? Returns its BAM page.
export async function atBam(title) {
  const t = norm(title);
  if (t.length < 2) return null;
  const films = await bamFilms();
  const hit = films.find((f) => f.nowPlaying && (norm(f.title) === t || f.url.endsWith('/' + t.replace(/ /g, '-'))));
  return hit ? { url: hit.url, nowPlaying: true } : null;
}

// ---------- club taste: what the club rated well or badly, as TMDB genre weights ----------
const detailCache = new Map();
export async function tmdbGenres(id) {
  if (detailCache.has(id)) return detailCache.get(id);
  const d = await tmdb(`/movie/${id}`).catch(() => null);
  const g = (d?.genres || []).map((x) => x.id);
  detailCache.set(id, g);
  return g;
}

export const ENERGETIC_GENRES = [28, 12, 35, 53, 80, 878]; // action, adventure, comedy, thriller, crime, sci-fi

export async function clubTaste() {
  const [picksRaw, reviewsFlat, watchFlat] = await pipeline([
    ['LRANGE', K.picks, '0', '59'], ['HGETALL', K.reviews], ['HGETALL', K.watch],
  ]);
  const picks = (picksRaw || []).map((p) => { try { return JSON.parse(p); } catch { return null; } }).filter((p) => p && p.id);
  const reviews = hashEntries(reviewsFlat).map(([k, v]) => ({ pick: Number(k.split('|')[0]), ...v }));
  const weights = {};
  const liked = [];
  const disliked = [];
  let slow = 0, paceAnswers = 0;
  for (const p of picks.slice(0, 24)) {
    const rs = reviews.filter((r) => r.pick === p.at && r.watched && r.stars);
    if (!rs.length) continue;
    const avg = rs.reduce((t, r) => t + r.stars, 0) / rs.length;
    const genres = await tmdbGenres(p.id);
    const w = avg - 3; // +2 for a 5-star movie, -2.5 for half a star
    for (const g of genres) weights[g] = (weights[g] || 0) + w;
    if (avg >= 3.5) liked.push({ id: p.id, title: p.title, avg });
    if (avg <= 2.5) disliked.push({ id: p.id, title: p.title, avg });
    if (picks.indexOf(p) < 3) {
      for (const r of rs) if (r.pace) { paceAnswers += 1; if (r.pace === 'dragged' || r.pace === 'slow burn') slow += 1; }
    }
  }
  // watchlists count a little too
  const watchIds = [];
  for (const [, w] of hashEntries(watchFlat)) for (const m of (w.movies || []).slice(0, 8)) if (m.id) watchIds.push(m.id);
  for (const id of [...new Set(watchIds)].slice(0, 24)) for (const g of await tmdbGenres(id)) weights[g] = (weights[g] || 0) + 0.3;
  // if recent picks mostly felt slow, nudge toward livelier genres
  const wantFaster = paceAnswers >= 2 && slow / paceAnswers > 0.5;
  if (wantFaster) for (const g of ENERGETIC_GENRES) weights[g] = (weights[g] || 0) + 1;
  liked.sort((a, b) => b.avg - a.avg);
  return { weights, liked, disliked, wantFaster };
}

export const tasteScore = (genreIds, weights) => (genreIds || []).reduce((t, g) => t + (weights[g] || 0), 0);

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
