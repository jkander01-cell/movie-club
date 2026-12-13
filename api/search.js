// GET /api/search?q=title — movie search through TMDB.
// Works with either a TMDB "API Key" (v3) or an "API Read Access Token" (v4) in TMDB_API_KEY.
import { send, fail } from './_lib.js';

export default async function handler(req, res) {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q.length < 2) return send(res, 200, { results: [] });
  const key = process.env.TMDB_API_KEY;
  if (!key) return send(res, 500, { error: 'TMDB_API_KEY is not set in Vercel.' });

  try {
    const url = new URL('https://api.themoviedb.org/3/search/movie');
    url.searchParams.set('query', q);
    url.searchParams.set('include_adult', 'false');
    const headers = { Accept: 'application/json' };
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else url.searchParams.set('api_key', key);

    const r = await fetch(url, { headers });
    if (!r.ok) return send(res, 502, { error: `TMDB said ${r.status}` });
    const j = await r.json();
    const results = (j.results || []).slice(0, 8).map((m) => ({
      id: m.id,
      title: m.title,
      year: (m.release_date || '').slice(0, 4),
      poster: m.poster_path || '',
    }));
    res.setHeader('Cache-Control', 's-maxage=3600');
    res.status(200).json({ results });
  } catch (e) { fail(res, e); }
}
