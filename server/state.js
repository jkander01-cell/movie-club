// GET /api/state — everything the homepage needs in one call.
// Also closes voting if the deadline has passed (there's no scheduler, so the next visit does it).
import {
  K, pipeline, hashEntries, parseMeta, parseRound, parseDates, picker, deadlineFor, pastDeadline, finalize,
  nowLocal, send, fail,
} from './_lib.js';

const READ = [
  ['GET', K.meta],
  ['GET', K.round],
  ['HGETALL', K.votes],
  ['LRANGE', K.picks, '0', '49'],
  ['HGETALL', K.watch],
  ['HGETALL', K.letterboxd],
  ['GET', K.dates],
  ['HGETALL', K.dateVotes],
  ['HGETALL', K.reviews],
  ['HGETALL', K.outings],
];

export default async function handler(req, res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Use GET' });
  try {
    let data = await pipeline(READ);
    let closedByDeadline = false;
    if (parseRound(data[1]) && pastDeadline(parseDates(data[6]))) {
      if (await finalize()) closedByDeadline = true;
      data = await pipeline(READ);
    }
    const [metaRaw, roundRaw, votesFlat, picks, watch, lbFlat, datesRaw, dateVotesFlat, reviewsFlat, outingsFlat] = data;
    const now = nowLocal();

    const meta = parseMeta(metaRaw);
    const dates = parseDates(datesRaw);
    const letterboxd = {};
    for (let i = 0; lbFlat && i < lbFlat.length; i += 2) letterboxd[lbFlat[i]] = lbFlat[i + 1];
    send(res, 200, {
      meta,
      picker: picker(meta),
      round: parseRound(roundRaw),
      votes: hashEntries(votesFlat).map(([key, v]) => ({ key, name: v.name, choice: v.choice ?? null })),
      dates,
      dateVotes: hashEntries(dateVotesFlat).map(([key, v]) => ({ key, name: v.name, dates: v.dates || [] })),
      deadline: deadlineFor(dates),
      pastDeadline: pastDeadline(dates),
      now,
      closedByDeadline,
      picks: (picks || []).map((p) => { try { return JSON.parse(p); } catch { return null; } }).filter(Boolean),
      watchlists: hashEntries(watch)
        .map(([key, w]) => ({ key, name: w.name, movies: w.movies || [] }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      letterboxd,
      reviews: hashEntries(reviewsFlat).map(([k, v]) => ({ pick: Number(k.split('|')[0]), key: k.split('|')[1], ...v })),
      outings: hashEntries(outingsFlat).map(([id, o]) => ({ id, ...o })).filter((o) => o.start >= now)
        .sort((a, b) => a.start.localeCompare(b.start)),
    });
  } catch (e) { fail(res, e); }
}
