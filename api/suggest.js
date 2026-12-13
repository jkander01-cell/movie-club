// POST /api/suggest — { name, movie, note } adds or replaces your suggestion.
// POST /api/suggest — { name, withdraw: true } takes it back out of the pool.
import { K, redis, body, send, fail, cleanName, cleanMovie, slug } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Add your name first.' });

    if (b.withdraw) {
      await redis('HDEL', K.suggestions, key);
      return send(res, 200, { ok: true });
    }

    const movie = cleanMovie(b.movie);
    if (!movie) return send(res, 400, { error: 'Pick a movie first.' });
    const note = String(b.note || '').trim().slice(0, 200);
    const s = { name, movie, note, picked: false, at: Date.now() };
    await redis('HSET', K.suggestions, key, JSON.stringify(s));
    send(res, 200, { ok: true, suggestion: { key, ...s } });
  } catch (e) { fail(res, e); }
}
