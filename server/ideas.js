// GET  /api/ideas  -> the main streaming services in the region, for the "services I have" picker
// POST /api/ideas  { seeds: [{ id, title }], exclude: [ids], services: [provider ids], round: n }
//   -> up to 8 movie ideas that are similar to the seeds and streaming right now
//
// Seeds are movies the picker likes (their watchlist and well-rated Letterboxd films).
// We ask TMDB for recommendations based on each seed, rank the ones that come up most,
// then keep only movies streaming on the picker's services (or anywhere, if they chose none).
// With no seeds, it falls back to well-reviewed movies that are streaming.
// Streaming data is from JustWatch via TMDB.
import { tmdb, REGION, body, send, fail, atBam, clubTaste, tasteScore } from './_lib.js';

const STREAMING = ['flatrate', 'free', 'ads'];
const SEEDS_PER_ROUND = 6;

const short = (m) => ({
  id: m.id,
  title: m.title,
  year: (m.release_date || '').slice(0, 4),
  poster: m.poster_path || '',
  rating: m.vote_average || 0,
  votes: m.vote_count || 0,
  released: m.release_date || '',
});

async function streamingOn(id) {
  try {
    const w = await tmdb(`/movie/${id}/watch/providers`);
    const here = w.results?.[REGION] || {};
    const seen = new Set();
    const list = [];
    for (const type of STREAMING) {
      for (const p of here[type] || []) {
        if (seen.has(p.provider_id)) continue;
        seen.add(p.provider_id);
        list.push({ id: p.provider_id, name: p.provider_name, logo: p.logo_path || '', free: type !== 'flatrate', priority: p.display_priority ?? 99 });
      }
    }
    return { link: here.link || '', list: list.sort((a, b) => a.priority - b.priority) };
  } catch {
    return { link: '', list: [] };
  }
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const j = await tmdb(`/watch/providers/movie?watch_region=${REGION}`);
      const services = (j.results || [])
        .map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path || '', rank: p.display_priorities?.[REGION] ?? p.display_priority ?? 999 }))
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 24)
        .map(({ rank, ...p }) => p);
      res.setHeader('Cache-Control', 's-maxage=86400');
      return res.status(200).json({ region: REGION, services });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Use GET or POST' });

    const b = body(req);
    const taste = await clubTaste().catch(() => ({ weights: {}, liked: [], disliked: [] }));
    const seeds = (Array.isArray(b.seeds) ? b.seeds : [])
      .filter((s) => Number.isInteger(Number(s?.id)) && Number(s.id) > 0)
      .slice(0, 60)
      .map((s) => ({ id: Number(s.id), title: String(s.title || '').slice(0, 120) }));
    // the club's best-rated picks count as taste too
    for (const l of taste.liked.slice(0, 6)) if (!seeds.some((s) => s.id === l.id)) seeds.push({ id: l.id, title: `${l.title} (club rated ${l.avg.toFixed(1)}★)` });
    const exclude = new Set((Array.isArray(b.exclude) ? b.exclude : []).map(Number));
    taste.liked.concat(taste.disliked).forEach((p) => exclude.add(p.id));
    seeds.forEach((s) => exclude.add(s.id));
    const services = (Array.isArray(b.services) ? b.services : []).map(Number).filter((n) => n > 0).slice(0, 30);
    const round = Math.max(0, Number(b.round) || 0);
    const today = new Date().toISOString().slice(0, 10);

    // 1. recommendations from a rotating handful of seeds ("More ideas" moves to the next handful)
    const pick = [];
    for (let i = 0; i < Math.min(SEEDS_PER_ROUND, seeds.length); i++) {
      pick.push(seeds[(round * SEEDS_PER_ROUND + i) % seeds.length]);
    }
    const candidates = new Map();
    const add = (m, score, because) => {
      if (!m?.id || exclude.has(m.id) || !m.poster_path || (m.vote_count || 0) < 50) return;
      if (m.release_date && m.release_date > today) return;
      const c = candidates.get(m.id) || { movie: short(m), score: 0, because: [], genres: m.genre_ids || [] };
      c.score += score;
      if (because && !c.because.includes(because)) c.because.push(because);
      candidates.set(m.id, c);
    };
    const recs = await Promise.all(pick.map((s) => tmdb(`/movie/${s.id}/recommendations`).then((j) => [s, j.results || []]).catch(() => [s, []])));
    for (const [seed, list] of recs) list.forEach((m, rank) => add(m, 1 + (20 - rank) / 20, seed.title));

    // 2. not enough? fill in with well-reviewed movies that are streaming now
    if (candidates.size < 12) {
      const q = new URLSearchParams({
        sort_by: 'vote_average.desc',
        'vote_count.gte': '1500',
        watch_region: REGION,
        with_watch_monetization_types: 'flatrate|free|ads',
        page: String(1 + (round % 8)),
      });
      if (services.length) q.set('with_watch_providers', services.join('|'));
      const d = await tmdb(`/discover/movie?${q}`).catch(() => ({ results: [] }));
      (d.results || []).forEach((m) => add(m, 0.5, ''));
    }

    // 3. nudge by what the club rated well or badly, then keep only what's streaming on their services
    for (const c of candidates.values()) c.score += 0.15 * tasteScore(c.genres, taste.weights);
    const ranked = [...candidates.values()]
      .sort((a, b) => b.score - a.score || b.movie.rating - a.movie.rating)
      .slice(0, 30);
    const withWatch = await Promise.all(ranked.map(async (c) => ({ ...c, watch: await streamingOn(c.movie.id) })));
    const ideas = withWatch
      .map((c) => ({
        ...c,
        watch: { link: c.watch.link, list: services.length ? c.watch.list.filter((p) => services.includes(p.id)) : c.watch.list },
      }))
      .filter((c) => c.watch.list.length)
      .slice(0, 8)
      .map((c) => ({
        ...c.movie,
        because: c.because.slice(0, 2),
        streaming: c.watch.list.slice(0, 4).map(({ priority, ...p }) => p),
        link: c.watch.link,
      }));

    // 4. in theaters now: rank TMDB's "now playing" by how well its genres match the picker's taste
    const genreWeight = {};
    for (const c of candidates.values()) for (const g of c.genres || []) genreWeight[g] = (genreWeight[g] || 0) + c.score;
    const playing = [];
    for (const page of [1, 2]) {
      const j = await tmdb(`/movie/now_playing?region=${REGION}&page=${page}`).catch(() => ({ results: [] }));
      playing.push(...(j.results || []));
    }
    const seenIds = new Set();
    const theaterPool = playing
      .filter((m) => m.poster_path && !exclude.has(m.id) && !seenIds.has(m.id) && seenIds.add(m.id))
      .map((m) => ({
        m,
        score: (m.genre_ids || []).reduce((t, g) => t + (genreWeight[g] || 0), 0)
          + (candidates.has(m.id) ? 50 : 0) + (m.vote_average || 0) / 2 + Math.log10((m.popularity || 1) + 1),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6 + (round % 3) * 2);
    const theaters = (await Promise.all(theaterPool.slice(-6).map(async ({ m }) => ({
      ...short(m),
      because: candidates.get(m.id)?.because.slice(0, 2) || [],
      bam: await atBam(m.title),
    }))))
      .sort((a, b) => (b.bam ? 1 : 0) - (a.bam ? 1 : 0))
      .slice(0, 5);

    send(res, 200, { region: REGION, ideas, theaters, usedSeeds: pick.map((s) => s.title) });
  } catch (e) { fail(res, e); }
}
