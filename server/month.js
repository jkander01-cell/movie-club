// POST /api/month — this month's movie, for the random and recommendation modes.
//   random:     { action: 'draw', name }                    draw from everyone's watchlists
//   recommend:  { action: 'recommend', name, movie, why }   recommend a movie you love (up to 3)
//               { action: 'unrecommend', name, movie }
//               { action: 'choose', name, fromKey, movie }  pick one of someone else's recommendations to watch
//               { action: 'unchoose', name }
import {
  K, redis, pipeline, hashEntries, parseMeta, parseRound, parseDates, pastDeadline, finalize, closeIfDone,
  hatOdds, drawFromHat, body, send, fail, cleanName, cleanMovie, slug,
} from './_lib.js';

const sameMovie = (a, b) => (a.id && b.id ? a.id === b.id : a.title === b.title);
const MAX_RECS = 3;

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Pick your name first.' });
    const [metaRaw, roundRaw, datesRaw] = await pipeline([['GET', K.meta], ['GET', K.round], ['GET', K.dates]]);
    const meta = parseMeta(metaRaw);
    if (meta.members.length && !meta.members.some((m) => slug(m) === key)) {
      return send(res, 403, { error: "You're not on the club list. Ask the organizer to add you." });
    }
    if (pastDeadline(parseDates(datesRaw))) return send(res, 400, { error: 'The deadline for this month has passed.' });

    if (b.action === 'draw') {
      if (meta.mode !== 'random') return send(res, 400, { error: "This month isn't a random draw." });
      if (parseRound(roundRaw)) return send(res, 409, { error: 'Already drawn! Refresh to see it.' });
      const got = await redis('SET', 'mc:drawlock', '1', 'NX', 'EX', '15');
      if (got !== 'OK') return send(res, 409, { error: 'Someone is drawing right now. Refresh in a second.' });
      try {
        const [watchFlat, picksRaw] = await pipeline([['HGETALL', K.watch], ['LRANGE', K.picks, '0', '-1']]);
        const picks = (picksRaw || []).map((p) => { try { return JSON.parse(p); } catch { return null; } }).filter(Boolean);
        const watchlists = hashEntries(watchFlat).map(([k, w]) => ({ key: k, name: w.name, movies: w.movies || [] }));
        const hat = hatOdds(watchlists, meta.members, picks);
        if (!hat.length) return send(res, 400, { error: 'The hat is empty. Add movies to your watchlists first.' });
        const win = drawFromHat(hat);
        const movie = win.movie;
        const names = win.people.map((p) => p.name);
        const fromLabel = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
        const pool = hat.map((e) => e.movie.title).slice(0, 80);
        const round = { mode: 'random', options: [movie], drawnFrom: fromLabel, drawnFromKey: win.people[0].key,
          drawnFromKeys: win.people.map((p) => p.key), shared: win.people.length, odds: win.odds, drawnBy: name, drawnAt: Date.now() };
        await pipeline([['SET', K.round, JSON.stringify(round)], ['DEL', K.votes]]);
        // no watch dates to vote on: the month is settled right away
        let pick = null;
        if (!parseDates(datesRaw).length) pick = await finalize();
        else pick = await closeIfDone();
        return send(res, 200, { ok: true, movie, from: fromLabel, shared: win.people.length, odds: win.odds, pool, closed: !!pick });
      } finally {
        await redis('DEL', 'mc:drawlock');
      }
    }

    if (['recommend', 'unrecommend', 'choose', 'unchoose'].includes(b.action) && meta.mode !== 'recommend') {
      return send(res, 400, { error: "This month isn't a recommendation month." });
    }

    if (b.action === 'recommend' || b.action === 'unrecommend') {
      const movie = cleanMovie(b.movie);
      if (!movie) return send(res, 400, { error: 'Pick a movie first.' });
      const raw = await redis('HGET', K.recs, key);
      let mine = { name, movies: [] };
      try { if (raw) mine = { ...JSON.parse(raw), name }; } catch { /* fresh */ }
      if (b.action === 'unrecommend') {
        const chosen = hashEntries(await redis('HGETALL', K.recChoices)).find(([, c]) => c.fromKey === key && sameMovie(c.movie, movie));
        if (chosen) return send(res, 409, { error: `${chosen[1].name} already chose this one to watch.` });
        mine.movies = mine.movies.filter((m) => !sameMovie(m, movie));
      } else {
        if (mine.movies.some((m) => sameMovie(m, movie))) return send(res, 200, { ok: true, recs: mine });
        if (mine.movies.length >= MAX_RECS) return send(res, 400, { error: `You can recommend up to ${MAX_RECS} movies.` });
        mine.movies.push({ ...movie, why: String(b.why || '').trim().slice(0, 280), at: Date.now() });
      }
      if (mine.movies.length) await redis('HSET', K.recs, key, JSON.stringify(mine));
      else await redis('HDEL', K.recs, key);
      return send(res, 200, { ok: true, recs: mine });
    }

    if (b.action === 'choose') {
      const fromKey = slug(b.fromKey);
      if (fromKey === key) return send(res, 400, { error: "Pick someone else's recommendation." });
      const raw = await redis('HGET', K.recs, fromKey);
      let theirs = null;
      try { theirs = raw ? JSON.parse(raw) : null; } catch { theirs = null; }
      const movie = (theirs?.movies || []).find((m) => sameMovie(m, b.movie || {}));
      if (!movie) return send(res, 404, { error: 'That recommendation is gone. Refresh.' });
      await redis('HSET', K.recChoices, key, JSON.stringify({ name, movie, fromKey, fromName: theirs.name, why: movie.why || '', at: Date.now() }));
      const pick = await closeIfDone();
      return send(res, 200, { ok: true, closed: !!pick });
    }

    if (b.action === 'unchoose') {
      await redis('HDEL', K.recChoices, key);
      return send(res, 200, { ok: true });
    }

    send(res, 400, { error: 'Unknown action.' });
  } catch (e) { fail(res, e); }
}
