// GET  /api/letterboxd?user=username  -> that member's recent Letterboxd diary (from their public RSS feed)
// POST /api/letterboxd { name, username } -> save (or clear, with an empty username) your Letterboxd username
import { K, redis, body, send, fail, cleanName, slug } from './_lib.js';

const VALID = /^[A-Za-z0-9_]{1,30}$/;

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'")
  .trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};

export function parseDiary(xml) {
  const items = xml.split('<item>').slice(1).map((chunk) => chunk.split('</item>')[0]);
  return items
    .map((it) => {
      const title = tag(it, 'letterboxd:filmTitle');
      if (!title) return null; // lists and other non-film items
      const img = (tag(it, 'description').match(/<img[^>]+src="([^"]+)"/) || [])[1] || '';
      const rating = parseFloat(tag(it, 'letterboxd:memberRating'));
      return {
        title,
        year: tag(it, 'letterboxd:filmYear'),
        tmdbId: Number(tag(it, 'tmdb:movieId')) || null,
        rating: Number.isFinite(rating) ? rating : null,
        rewatch: tag(it, 'letterboxd:rewatch') === 'Yes',
        liked: tag(it, 'letterboxd:memberLike') === 'Yes',
        watched: tag(it, 'letterboxd:watchedDate'),
        link: tag(it, 'link'),
        poster: img.startsWith('https://') ? img : '',
      };
    })
    .filter(Boolean);
}

export default async function handler(req, res) {
  try {
    if (req.method === 'POST') {
      const b = body(req);
      const key = slug(cleanName(b.name));
      if (!key) return send(res, 400, { error: 'Pick your name first.' });
      const username = String(b.username || '').trim().replace(/^@/, '')
        .replace(/^https?:\/\/(www\.)?letterboxd\.com\//i, '').replace(/\/.*$/, '');
      if (!username) {
        await redis('HDEL', K.letterboxd, key);
        return send(res, 200, { ok: true, username: '' });
      }
      if (!VALID.test(username)) return send(res, 400, { error: "That doesn't look like a Letterboxd username." });
      await redis('HSET', K.letterboxd, key, username);
      return send(res, 200, { ok: true, username });
    }

    const user = String(req.query.user || '');
    if (!VALID.test(user)) return send(res, 400, { error: 'Bad username.' });
    const r = await fetch(`https://letterboxd.com/${encodeURIComponent(user)}/rss/`, {
      headers: { 'User-Agent': 'our-cool-ass-movie-club (majordudemedia.com)', Accept: 'application/rss+xml, text/xml' },
    });
    if (r.status === 404) return send(res, 404, { error: `No Letterboxd account called ${user}.` });
    if (!r.ok) return send(res, 502, { error: `Letterboxd didn't answer (${r.status}). Try again later.` });
    const entries = parseDiary(await r.text());
    res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');
    res.status(200).json({ user, entries });
  } catch (e) { fail(res, e); }
}
