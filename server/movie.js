// GET /api/movie?id=TMDB_ID — genres, summary, runtime and where it's streaming (US by default).
// Streaming data comes from JustWatch via TMDB; the site credits both in the footer, as TMDB requires.
import { send, fail, tmdb, REGION } from './_lib.js';

const providers = (list) => (list || [])
  .sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99))
  .slice(0, 8)
  .map((p) => ({ name: p.provider_name, logo: p.logo_path || '' }));

export default async function handler(req, res) {
  const id = Number(req.query.id);
  if (!Number.isInteger(id) || id <= 0) return send(res, 400, { error: 'Bad movie id.' });
  if (!process.env.TMDB_API_KEY) return send(res, 500, { error: 'TMDB_API_KEY is not set in Vercel.' });
  try {
    const [d, w] = await Promise.all([tmdb(`/movie/${id}`), tmdb(`/movie/${id}/watch/providers`)]);
    const here = w.results?.[REGION] || {};
    res.setHeader('Cache-Control', 's-maxage=43200, stale-while-revalidate=86400');
    res.status(200).json({
      id,
      genres: (d.genres || []).map((g) => g.name),
      overview: d.overview || '',
      tagline: d.tagline || '',
      runtime: d.runtime || null,
      region: REGION,
      watch: {
        link: here.link || '',
        stream: providers(here.flatrate),
        free: providers([...(here.free || []), ...(here.ads || [])]),
        rent: providers(here.rent),
        buy: providers(here.buy),
      },
    });
  } catch (e) {
    if (e.status === 404) return send(res, 404, { error: 'Movie not found.' });
    fail(res, e);
  }
}
