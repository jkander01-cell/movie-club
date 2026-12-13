// GET /api/movie?id=TMDB_ID — genres, summary, runtime and where it's streaming (US by default).
// Streaming data comes from JustWatch via TMDB; the site credits both in the footer, as TMDB requires.
import { send, fail, tmdb, REGION, atBam, showtimeLinks } from './_lib.js';

// Released in theaters here within the last ~3 months, and not in the future?
function recentlyInTheaters(releaseDates) {
  const here = (releaseDates.results || []).find((r) => r.iso_3166_1 === REGION);
  const now = Date.now();
  return (here?.release_dates || []).some((r) => {
    if (r.type !== 2 && r.type !== 3) return false; // 2 = limited theatrical, 3 = theatrical
    const t = Date.parse(r.release_date);
    return t <= now && now - t < 100 * 24 * 3600 * 1000;
  });
}

const providers = (list) => (list || [])
  .sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99))
  .slice(0, 8)
  .map((p) => ({ name: p.provider_name, logo: p.logo_path || '' }));

export default async function handler(req, res) {
  const id = Number(req.query.id);
  if (!Number.isInteger(id) || id <= 0) return send(res, 400, { error: 'Bad movie id.' });
  if (!process.env.TMDB_API_KEY) return send(res, 500, { error: 'TMDB_API_KEY is not set in Vercel.' });
  try {
    const [d, w, rel] = await Promise.all([
      tmdb(`/movie/${id}`),
      tmdb(`/movie/${id}/watch/providers`),
      tmdb(`/movie/${id}/release_dates`).catch(() => ({ results: [] })),
    ]);
    const bam = await atBam(d.title);
    const inTheaters = !!bam || recentlyInTheaters(rel);
    const here = w.results?.[REGION] || {};
    res.setHeader('Cache-Control', 's-maxage=10800, stale-while-revalidate=43200');
    res.status(200).json({
      id,
      genres: (d.genres || []).map((g) => g.name),
      overview: d.overview || '',
      tagline: d.tagline || '',
      runtime: d.runtime || null,
      region: REGION,
      theaters: inTheaters ? { bam, ...showtimeLinks(d.title, (d.release_date || '').slice(0, 4)) } : null,
      watch: {
        link: here.link || '',
        stream: providers(here.flatrate),
        free: providers([...(here.free || []), ...(here.ads || [])]),
        rent: providers(here.rent),
      },
    });
  } catch (e) {
    if (e.status === 404) return send(res, 404, { error: 'Movie not found.' });
    fail(res, e);
  }
}
