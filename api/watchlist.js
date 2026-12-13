// POST /api/watchlist — { name, action: 'add' | 'remove', movie }
import { K, redis, body, send, fail, cleanName, cleanMovie, slug } from './_lib.js';

const MAX = 100;

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Add your name first.' });
    const movie = cleanMovie(b.movie);
    if (!movie) return send(res, 400, { error: 'Pick a movie first.' });

    const raw = await redis('HGET', K.watch, key);
    let list = { name, movies: [] };
    try { if (raw) list = { ...JSON.parse(raw), name }; } catch { /* start fresh */ }

    const same = (m) => (movie.id ? m.id === movie.id : m.title === movie.title);
    if (b.action === 'remove') {
      list.movies = list.movies.filter((m) => !same(m));
    } else {
      if (!list.movies.some(same)) list.movies.unshift(movie);
      list.movies = list.movies.slice(0, MAX);
    }

    if (list.movies.length) await redis('HSET', K.watch, key, JSON.stringify(list));
    else await redis('HDEL', K.watch, key);
    send(res, 200, { ok: true, watchlist: { key, ...list } });
  } catch (e) { fail(res, e); }
}
