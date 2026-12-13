// POST /api/vote — { name, choice?: option index, dates?: [date indexes that work] }
// Send either or both. Voting again changes your vote. `dates: []` means none of the dates work.
// When everyone in the club has picked a movie (and answered the dates, if there are any), voting closes on its own.
import {
  K, redis, pipeline, hashEntries, parseMeta, parseRound, finalize, doneVoting, body, send, fail, cleanName, slug,
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Pick your name first.' });

    const [metaRaw, roundRaw, prevRaw] = await pipeline([['GET', K.meta], ['GET', K.round], ['HGET', K.votes, key]]);
    const meta = parseMeta(metaRaw);
    const round = parseRound(roundRaw);
    if (!round) return send(res, 400, { error: 'Voting is not open yet.' });
    if (meta.members.length && !meta.members.some((m) => slug(m) === key)) {
      return send(res, 403, { error: "You're not on the club list. Ask the organizer to add you." });
    }

    let vote = { name, choice: null, dates: null };
    try { if (prevRaw) vote = { ...vote, ...JSON.parse(prevRaw), name }; } catch { /* start fresh */ }

    if (b.choice !== undefined) {
      const choice = Number(b.choice);
      if (!Number.isInteger(choice) || choice < 0 || choice >= round.options.length) {
        return send(res, 400, { error: 'That option does not exist.' });
      }
      vote.choice = choice;
    }
    if (b.dates !== undefined) {
      const n = (round.dates || []).length;
      if (!Array.isArray(b.dates)) return send(res, 400, { error: 'Dates must be a list.' });
      vote.dates = [...new Set(b.dates.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < n))].sort();
    }
    vote.at = Date.now();
    await redis('HSET', K.votes, key, JSON.stringify(vote));

    // Everyone done?
    const votes = new Map(hashEntries(await redis('HGETALL', K.votes)));
    const everyone = meta.members.length > 0 && meta.members.every((m) => doneVoting(round, votes.get(slug(m))));
    if (everyone) {
      const pick = await finalize();
      return send(res, 200, { ok: true, closed: true, pick });
    }
    send(res, 200, { ok: true, closed: false });
  } catch (e) { fail(res, e); }
}
