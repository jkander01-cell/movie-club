// GET /api/state — everything the homepage needs in one call.
import { K, pipeline, hashEntries, parseMeta, send, fail } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Use GET' });
  try {
    const [sugs, picks, meta, watch] = await pipeline([
      ['HGETALL', K.suggestions],
      ['LRANGE', K.picks, '0', '49'],
      ['GET', K.meta],
      ['HGETALL', K.watch],
    ]);
    const suggestions = hashEntries(sugs)
      .map(([key, s]) => ({ key, ...s }))
      .sort((a, b) => a.at - b.at);
    const pickList = (picks || []).map((p) => { try { return JSON.parse(p); } catch { return null; } }).filter(Boolean);
    const watchlists = hashEntries(watch)
      .map(([key, w]) => ({ key, name: w.name, movies: w.movies || [] }))
      .sort((a, b) => a.name.localeCompare(b.name));
    send(res, 200, { meta: parseMeta(meta), suggestions, picks: pickList, watchlists });
  } catch (e) { fail(res, e); }
}
