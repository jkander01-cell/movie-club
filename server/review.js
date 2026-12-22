// POST /api/review — how a club pick went, from one member.
//   { name, at: pick id, watched: false }                       "I didn't watch it"
//   { name, at, watched: true, stars, pace, ending, feel: [], rewatch, take }
// Sending again updates your answers.
import { K, redis, parseMeta, body, send, fail, cleanName, slug } from './_lib.js';

export const QUESTIONS = {
  pace: ['slow burn', 'just right', 'high energy', 'dragged'],
  ending: ['nailed it', 'cheesy', 'left me thinking', 'lost me'],
  feel: ['fun', 'intense', 'heavy', 'weird', 'moving'],
  rewatch: ['yes', 'maybe', 'no'],
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    if (!key) return send(res, 400, { error: 'Pick your name first.' });
    const meta = parseMeta(await redis('GET', K.meta));
    if (meta.members.length && !meta.members.some((m) => slug(m) === key)) {
      return send(res, 403, { error: "You're not on the club list. Ask the organizer to add you." });
    }
    const at = Number(b.at);
    const picks = await redis('LRANGE', K.picks, '0', '-1');
    if (!(picks || []).some((p) => { try { return JSON.parse(p).at === at; } catch { return false; } })) {
      return send(res, 404, { error: 'That movie is not in the club history.' });
    }

    let review;
    if (b.watched === false) {
      review = { name, watched: false, at: Date.now() };
    } else {
      const stars = Math.round(Number(b.stars) * 2) / 2;
      if (!(stars >= 0.5 && stars <= 5)) return send(res, 400, { error: 'Give it between half a star and 5 stars.' });
      const one = (q) => (QUESTIONS[q].includes(b[q]) ? b[q] : '');
      review = {
        name,
        watched: true,
        stars,
        pace: one('pace'),
        ending: one('ending'),
        feel: [...new Set((Array.isArray(b.feel) ? b.feel : []).filter((f) => QUESTIONS.feel.includes(f)))],
        rewatch: one('rewatch'),
        take: String(b.take || '').trim().slice(0, 200),
        at: Date.now(),
      };
    }
    await redis('HSET', K.reviews, `${at}|${key}`, JSON.stringify(review));
    send(res, 200, { ok: true, review });
  } catch (e) { fail(res, e); }
}
