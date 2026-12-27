// The only serverless function. Every /api/... request is rewritten here (see vercel.json)
// and handed to the matching handler in /server. Keeping one function stays well under
// the Hobby plan's limit on functions per deployment.
import state from '../server/state.js';
import search from '../server/search.js';
import options from '../server/options.js';
import vote from '../server/vote.js';
import admin from '../server/admin.js';
import movie from '../server/movie.js';
import ideas from '../server/ideas.js';
import letterboxd from '../server/letterboxd.js';
import watchlist from '../server/watchlist.js';
import review from '../server/review.js';
import theaters from '../server/theaters.js';
import quiz from '../server/quiz.js';
import month from '../server/month.js';

const routes = { state, search, options, vote, admin, movie, ideas, letterboxd, watchlist, review, theaters, quiz, month };

export default async function handler(req, res) {
  const name = String(req.query.route || '').split('/')[0];
  const route = routes[name];
  if (!route) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ error: 'Not found' });
  }
  return route(req, res);
}
