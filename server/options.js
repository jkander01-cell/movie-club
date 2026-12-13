// POST /api/options — { name, movies: [1 to 3 movies, each with an optional `why`], dates: [up to 3 'YYYY-MM-DDTHH:MM'] }
// Only the person whose turn it is can set the options. Changing them resets the votes.
import {
  K, redis, pipeline, parseMeta, picker, body, send, fail, cleanName, cleanMovie, slug,
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const meta = parseMeta(await redis('GET', K.meta));
    const turn = picker(meta);
    if (!turn) return send(res, 400, { error: "The organizer hasn't set up the turn order yet." });
    if (slug(name) !== slug(turn)) return send(res, 403, { error: `It's ${turn}'s turn to pick this month.` });

    const movies = (Array.isArray(b.movies) ? b.movies : [])
      .map((m) => { const c = cleanMovie(m); return c && { ...c, why: String(m.why || '').trim().slice(0, 280) }; })
      .filter(Boolean);
    const unique = movies.filter((m, i) => movies.findIndex((x) => (m.id ? x.id === m.id : x.title === m.title)) === i);
    if (unique.length < 1 || unique.length > 3) return send(res, 400, { error: 'Pick between 1 and 3 movies.' });

    const dates = [...new Set((Array.isArray(b.dates) ? b.dates : [])
      .map((d) => String(d || '').trim().slice(0, 16))
      .filter((d) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d)))].sort().slice(0, 3);

    const round = { picker: turn, options: unique, dates, openedAt: Date.now() };
    await pipeline([['SET', K.round, JSON.stringify(round)], ['DEL', K.votes]]);
    send(res, 200, { ok: true, round });
  } catch (e) { fail(res, e); }
}
