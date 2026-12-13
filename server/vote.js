// POST /api/vote — { name, choice?: option index, dates?: [indexes of the organizer's dates that work] }
// Send either or both. Voting again changes your vote. `dates: []` means none of the dates work.
// Voting closes on its own when everyone has voted, or at the deadline (7 days before the first date).
import {
  K, redis, pipeline, hashEntries, parseMeta, parseRound, parseDates, pastDeadline, everyoneVoted, finalize,
  body, send, fail, cleanName, slug,
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Pick your name first.' });

    const [metaRaw, roundRaw, datesRaw] = await pipeline([['GET', K.meta], ['GET', K.round], ['GET', K.dates]]);
    const meta = parseMeta(metaRaw);
    const round = parseRound(roundRaw);
    const dates = parseDates(datesRaw);
    if (meta.members.length && !meta.members.some((m) => slug(m) === key)) {
      return send(res, 403, { error: "You're not on the club list. Ask the organizer to add you." });
    }
    if (pastDeadline(dates)) return send(res, 400, { error: 'Voting closed at the deadline.' });

    const writes = [];
    if (b.choice !== undefined) {
      if (!round) return send(res, 400, { error: 'There are no movies to vote on yet.' });
      const choice = Number(b.choice);
      if (!Number.isInteger(choice) || choice < 0 || choice >= round.options.length) {
        return send(res, 400, { error: 'That option does not exist.' });
      }
      writes.push(['HSET', K.votes, key, JSON.stringify({ name, choice, at: Date.now() })]);
    }
    if (b.dates !== undefined) {
      if (!dates.length) return send(res, 400, { error: "The organizer hasn't set dates yet." });
      if (!Array.isArray(b.dates)) return send(res, 400, { error: 'Dates must be a list.' });
      const picked = [...new Set(b.dates.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < dates.length))].sort();
      writes.push(['HSET', K.dateVotes, key, JSON.stringify({ name, dates: picked, at: Date.now() })]);
    }
    if (!writes.length) return send(res, 400, { error: 'Nothing to vote on.' });
    await pipeline(writes);

    if (round) {
      const [v, dv] = await pipeline([['HGETALL', K.votes], ['HGETALL', K.dateVotes]]);
      if (everyoneVoted(meta, new Map(hashEntries(v)), new Map(hashEntries(dv)), dates)) {
        const pick = await finalize();
        if (pick) return send(res, 200, { ok: true, closed: true, pick });
      }
    }
    send(res, 200, { ok: true, closed: false });
  } catch (e) { fail(res, e); }
}
