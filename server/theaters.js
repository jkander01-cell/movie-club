// GET  /api/theaters  -> movies to go see together: what's playing (or opening soon) at BAM with its real
//                        screenings and ticket links, ranked by the club's taste, plus a few elsewhere in theaters.
// POST /api/theaters  { name, screening: { id, film, filmUrl, start, ticket, venue }, going: true|false }
//                     -> say you're in (or out) for a specific BAM screening.
import {
  K, redis, parseMeta, tmdb, REGION, bamFilms, bamFilm, clubTaste, tasteScore, showtimeLinks,
  body, send, fail, cleanName, slug, nowLocal,
} from './_lib.js';

const norm = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[\u2018\u2019']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Find the TMDB movie for a BAM title. BAM pages live under /film/<year>/..., which helps pick the right one.
async function matchTmdb(film) {
  const year = Number((film.url.match(/\/film\/(\d{4})\//) || [])[1]) || new Date().getFullYear();
  const j = await tmdb(`/search/movie?query=${encodeURIComponent(film.title)}&include_adult=false`).catch(() => ({ results: [] }));
  const t = norm(film.title);
  const scored = (j.results || []).map((m) => {
    const y = Number((m.release_date || '').slice(0, 4)) || 0;
    let s = 0;
    if (norm(m.title) === t || norm(m.original_title) === t) s += 5;
    if (y && Math.abs(y - year) <= 1) s += 3;
    else if (y && y < year - 3) s -= 2; // probably an older film with the same name
    s += Math.min(2, (m.popularity || 0) / 20);
    return { m, s };
  }).sort((a, b) => b.s - a.s);
  const best = scored[0];
  return best && best.s >= 5 ? best.m : null;
}

async function list() {
  const [films, taste, picksRaw] = await Promise.all([
    bamFilms(), clubTaste().catch(() => ({ weights: {}, liked: [] })), redis('LRANGE', K.picks, '0', '-1').catch(() => []),
  ]);
  const picked = new Set((picksRaw || []).map((p) => { try { return JSON.parse(p).id; } catch { return null; } }).filter(Boolean));
  const upcoming = films.filter((f) => !f.series).slice(0, 14);
  const bam = (await Promise.all(upcoming.map(async (f) => {
    const [info, m] = await Promise.all([bamFilm(f.url), matchTmdb(f)]);
    if (!info.screenings.length && !f.nowPlaying && !/^opens/i.test(f.status)) return null;
    if (m && picked.has(m.id)) return null; // the club already watched this one
    const score = (f.nowPlaying ? 3 : 1)
      + tasteScore(m?.genre_ids, taste.weights)
      + (m?.vote_count > 30 ? (m.vote_average - 6) : 0);
    return {
      title: f.title,
      bamUrl: f.url,
      status: f.status,
      nowPlaying: f.nowPlaying,
      image: f.image,
      blurb: info.description,
      runtime: info.runtime,
      price: info.price,
      screenings: info.screenings.slice(0, 40),
      tmdb: m ? { id: m.id, title: m.title, year: (m.release_date || '').slice(0, 4), poster: m.poster_path || '', rating: m.vote_average || 0, votes: m.vote_count || 0, genres: m.genre_ids || [] } : null,
      score,
    };
  }))).filter(Boolean).sort((a, b) => b.score - a.score);

  // a few big ones elsewhere, for when nothing at BAM fits
  const bamIds = new Set([...bam.map((f) => f.tmdb?.id).filter(Boolean), ...picked]);
  const np = await tmdb(`/movie/now_playing?region=${REGION}`).catch(() => ({ results: [] }));
  const elsewhere = (np.results || [])
    .filter((m) => m.poster_path && !bamIds.has(m.id) && (m.vote_count || 0) >= 20)
    .map((m) => ({ m, score: tasteScore(m.genre_ids, taste.weights) + (m.vote_average - 6) + Math.log10((m.popularity || 1) + 1) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ m }) => ({
      id: m.id, title: m.title, year: (m.release_date || '').slice(0, 4), poster: m.poster_path || '',
      rating: m.vote_average || 0, links: showtimeLinks(m.title),
    }));

  return { bam, elsewhere, tasteUsed: Object.keys(taste.weights).length > 0, wantFaster: !!taste.wantFaster };
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const data = await list();
      res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');
      return res.status(200).json(data);
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Use GET or POST' });

    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Pick your name first.' });
    const meta = parseMeta(await redis('GET', K.meta));
    if (meta.members.length && !meta.members.some((m) => slug(m) === key)) {
      return send(res, 403, { error: "You're not on the club list. Ask the organizer to add you." });
    }
    const sc = b.screening || {};
    const id = String(sc.id || '').replace(/[^0-9A-Za-z:-]/g, '').slice(0, 40);
    const start = String(sc.start || '').slice(0, 16);
    if (!id || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start)) return send(res, 400, { error: 'Unknown screening.' });
    if (start < nowLocal()) return send(res, 400, { error: 'That screening already started.' });
    const ticket = /^https:\/\/(commerce\.)?bam\.org\//.test(sc.ticket || '') ? sc.ticket : '';
    const filmUrl = /^https:\/\/www\.bam\.org\/film\//.test(sc.filmUrl || '') ? sc.filmUrl : '';

    const raw = await redis('HGET', K.outings, id);
    let o = { film: String(sc.film || '').slice(0, 120), filmUrl, start, ticket, venue: String(sc.venue || '').slice(0, 60), people: [] };
    try { if (raw) o = { ...o, ...JSON.parse(raw) }; } catch { /* fresh */ }
    o.people = o.people.filter((p) => p.key !== key);
    if (b.going !== false) o.people.push({ key, name });
    if (o.people.length) await redis('HSET', K.outings, id, JSON.stringify(o));
    else await redis('HDEL', K.outings, id);
    send(res, 200, { ok: true, outing: { id, ...o } });
  } catch (e) { fail(res, e); }
}
