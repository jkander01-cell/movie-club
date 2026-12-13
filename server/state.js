// GET /api/state — everything the homepage needs in one call.
import { K, pipeline, hashEntries, parseMeta, parseRound, picker, send, fail } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Use GET' });
  try {
    const [metaRaw, roundRaw, votesFlat, picks, watch, lbFlat] = await pipeline([
      ['GET', K.meta],
      ['GET', K.round],
      ['HGETALL', K.votes],
      ['LRANGE', K.picks, '0', '49'],
      ['HGETALL', K.watch],
      ['HGETALL', K.letterboxd],
    ]);
    const letterboxd = {};
    for (let i = 0; lbFlat && i < lbFlat.length; i += 2) letterboxd[lbFlat[i]] = lbFlat[i + 1];
    const meta = parseMeta(metaRaw);
    const votes = hashEntries(votesFlat).map(([key, v]) => ({ key, name: v.name, choice: v.choice ?? null, dates: Array.isArray(v.dates) ? v.dates : null }));
    const pickList = (picks || []).map((p) => { try { return JSON.parse(p); } catch { return null; } }).filter(Boolean);
    const watchlists = hashEntries(watch)
      .map(([key, w]) => ({ key, name: w.name, movies: w.movies || [] }))
      .sort((a, b) => a.name.localeCompare(b.name));
    send(res, 200, {
      meta,
      picker: picker(meta),
      round: parseRound(roundRaw),
      votes,
      picks: pickList,
      watchlists,
      letterboxd,
    });
  } catch (e) { fail(res, e); }
}
