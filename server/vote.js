// POST /api/vote — { name, choice: option index }
// One vote per person; voting again changes it. When everyone in the club has voted, voting closes on its own.
import {
  K, redis, pipeline, hashEntries, parseMeta, parseRound, finalize, body, send, fail, cleanName, slug,
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Pick your name first.' });

    const [metaRaw, roundRaw] = await pipeline([['GET', K.meta], ['GET', K.round]]);
    const meta = parseMeta(metaRaw);
    const round = parseRound(roundRaw);
    if (!round) return send(res, 400, { error: 'Voting is not open yet.' });
    const choice = Number(b.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= round.options.length) {
      return send(res, 400, { error: 'That option does not exist.' });
    }
    if (meta.members.length && !meta.members.some((m) => slug(m) === key)) {
      return send(res, 403, { error: "You're not on the club list. Ask the organizer to add you." });
    }

    await redis('HSET', K.votes, key, JSON.stringify({ name, choice, at: Date.now() }));

    // Everyone in?
    const voted = new Set(hashEntries(await redis('HGETALL', K.votes)).map(([k]) => k));
    const everyone = meta.members.length > 0 && meta.members.every((m) => voted.has(slug(m)));
    if (everyone) {
      const pick = await finalize();
      return send(res, 200, { ok: true, closed: true, pick });
    }
    send(res, 200, { ok: true, closed: false });
  } catch (e) { fail(res, e); }
}
