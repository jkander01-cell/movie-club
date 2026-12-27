// POST /api/quiz — the post-movie quiz game. Questions come one at a time and are graded here,
// so the answers never reach the browser before you answer, and refreshing doesn't reset the clock.
//   { action: 'status', name, at }        quiz state for a pick (writes the quiz the first time if needed)
//   { action: 'next',   name, at }        your current question
//   { action: 'answer', name, at, i, choice }
//   { action: 'deep',   name, at, text }  the open "deep cut" question at the end
// In a recommendation month everyone watched a different movie, so also send movieId.
// Quizzes are stored under "<at>" for a club movie, or "<at>:<movieId>" for a recommendation-month movie.
import { K, redis, pipeline, hashEntries, parseMeta, nowLocal, body, send, fail, cleanName, slug } from './_lib.js';
import { generateQuiz } from './quizgen.js';

export const Q_MS = 20000;      // time per multiple-choice question
export const DEEP_MS = 30000;   // time for the deep cut
const GRACE_MS = 1500;          // allowance for slow connections

// ---------- scoring ----------
// Right answer: 100 m, plus up to 100 m more for speed. Three or more right in a row: +50 m each.
export function pointsFor(correct, ms, streak) {
  if (!correct) return 0;
  const left = Math.max(0, Q_MS - ms) / Q_MS;
  return 100 + Math.round(100 * left) + (streak >= 3 ? 50 : 0);
}

const normAns = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[\u2018\u2019']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(the|a|an|mr|mrs|ms|dr)\b/g, ' ').replace(/\s+/g, ' ').trim();

function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

// Match a typed answer to the accepted list: exact, a full word or name inside it, or a small typo.
export function matchDeep(text, answers) {
  const t = normAns(text);
  if (t.length < 2) return '';
  let best = '', bestScore = Infinity;
  for (const a of answers) {
    const n = normAns(a);
    if (!n) continue;
    if (n === t) return a;
    const words = n.split(' ');
    if (t.length >= 3 && (words.includes(t) || (t.includes(' ') && n.includes(t)) || (n.length >= 4 && t.includes(n)))) {
      if (1 < bestScore) { best = a; bestScore = 1; }
      continue;
    }
    const d = lev(t, n);
    const allowed = n.length <= 4 ? 0 : n.length <= 8 ? 1 : 2;
    if (d <= allowed && d + 1 < bestScore) { best = a; bestScore = d + 1; }
  }
  return best;
}

// A deep-cut answer nobody else gave is worth the most.
export function deepPoints(match, allPlays) {
  if (!match) return 0;
  const same = allPlays.filter((p) => p.deep?.match === match).length;
  return 100 + (same <= 1 ? 200 : same === 2 ? 100 : 0);
}

export function leaderboard(quiz, plays) {
  return plays
    .map((p) => {
      const mc = (p.answers || []).reduce((t, a) => t + (a.points || 0), 0);
      const deep = deepPoints(p.deep?.match, plays);
      return {
        key: p.key, name: p.name, done: !!p.done,
        correct: (p.answers || []).filter((a) => a.correct).length,
        total: quiz.questions.length,
        deepMatch: p.deep?.match || '', deepText: p.deep?.text || '',
        deepRare: !!p.deep?.match && plays.filter((x) => x.deep?.match === p.deep.match).length <= 1,
        depth: mc + deep,
      };
    })
    .sort((a, b) => b.depth - a.depth);
}

// ---------- storage ----------
const playKey = (qk, key) => `${qk}|${key}`;
async function getQuiz(at) {
  const raw = await redis('HGET', K.quizzes, String(at));
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}
async function getPlays(at) {
  const flat = await redis('HGETALL', K.quizPlays);
  return hashEntries(flat).filter(([k]) => k.startsWith(`${at}|`)).map(([k, v]) => ({ key: k.split('|')[1], ...v }));
}
const savePlay = (at, key, play) => redis('HSET', K.quizPlays, playKey(at, key), JSON.stringify(play));

// The movie a quiz is about: the club pick itself, or one movie from a recommendation month.
export function quizTarget(pick, movieId) {
  if (pick.mode === 'recommend') {
    const a = (pick.assignments || []).find((x) => String(x.movie?.id) === String(movieId));
    return a ? { id: a.movie.id, title: a.movie.title, year: a.movie.year, at: `${pick.at}:${a.movie.id}` } : null;
  }
  return { id: pick.id, title: pick.title, year: pick.year, at: String(pick.at) };
}

export async function findPick(at) {
  const list = await redis('LRANGE', K.picks, '0', '-1');
  for (const p of list || []) { try { const x = JSON.parse(p); if (x.at === at) return x; } catch { /* skip */ } }
  return null;
}

// Write the quiz the first time anyone asks after the watch date. One request writes it; others wait.
export async function ensureQuiz(pick, { force = false, plot = '' } = {}) {
  const at = pick.at;
  let quiz = force ? null : await getQuiz(at);
  if (quiz && quiz.status !== 'error') return quiz;
  // after a failure, wait a bit before trying again on its own (2 minutes if Google was just busy)
  const wait = quiz && /busy|demand/i.test(quiz.message || '') ? 2 * 60 * 1000 : 10 * 60 * 1000;
  if (quiz && quiz.status === 'error' && Date.now() - (quiz.createdAt || 0) < wait) return quiz;
  if (!pick.id) return { status: 'needsPlot', message: "This pick has no TMDB match, so the quiz can't be written automatically." };
  const lockKey = `mc:quizlock:${at}`;
  const got = await redis('SET', lockKey, '1', 'NX', 'EX', '120');
  if (got !== 'OK') return { status: 'generating' };
  try {
    const q = await generateQuiz({ id: pick.id, title: pick.title, year: pick.year }, plot);
    quiz = { status: 'live', ...q };
  } catch (e) {
    quiz = { status: e.code === 'NEEDS_PLOT' ? 'needsPlot' : 'error', message: e.message, createdAt: Date.now() };
  } finally {
    await redis('DEL', lockKey);
  }
  await redis('HSET', K.quizzes, String(at), JSON.stringify(quiz));
  return quiz;
}

function publicQuestion(quiz, play) {
  const i = play.i;
  if (i < quiz.questions.length) {
    const q = quiz.questions[i];
    return { type: 'mc', i, total: quiz.questions.length, kind: q.kind, q: q.q, options: q.options, limitMs: Q_MS,
      remainingMs: Math.max(0, Q_MS - (Date.now() - play.servedAt)), streak: play.streak || 0, depth: depthSoFar(play) };
  }
  if (quiz.deepCut && !play.deep) {
    return { type: 'deep', i, total: quiz.questions.length, q: quiz.deepCut.q, limitMs: DEEP_MS,
      remainingMs: Math.max(0, DEEP_MS - (Date.now() - play.servedAt)), depth: depthSoFar(play) };
  }
  return { type: 'done' };
}
const depthSoFar = (play) => (play.answers || []).reduce((t, a) => t + (a.points || 0), 0);

function review(quiz, play, plays) {
  return {
    questions: quiz.questions.map((q, i) => ({ ...q, mine: play.answers?.[i] ?? null })),
    deepCut: quiz.deepCut ? { q: quiz.deepCut.q, answers: quiz.deepCut.answers, explain: quiz.deepCut.explain, mine: play.deep || null,
      others: plays.filter((p) => p.key !== play.key && p.deep?.text).map((p) => ({ name: p.name, text: p.deep.text, match: p.deep.match })) } : null,
    source: quiz.source,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  try {
    const b = body(req);
    const name = cleanName(b.name);
    const key = slug(name);
    const at = Number(b.at);
    if (!key) return send(res, 400, { error: 'Pick your name first.' });
    const meta = parseMeta(await redis('GET', K.meta));
    if (meta.members.length && !meta.members.some((m) => slug(m) === key)) {
      return send(res, 403, { error: "You're not on the club list. Ask the organizer to add you." });
    }
    const pick = await findPick(at);
    if (!pick) return send(res, 404, { error: 'That movie is not in the club history.' });
    if (!pick.date || pick.date > nowLocal()) return send(res, 400, { error: "The quiz opens after the watch date." });
    const target = quizTarget(pick, b.movieId);
    if (!target) return send(res, 404, { error: 'That movie is not part of this month.' });
    const qk = target.at;

    if (b.action === 'status') {
      const quiz = await ensureQuiz(target);
      if (quiz.status !== 'live') return send(res, 200, { status: quiz.status, message: quiz.message || '' });
      const plays = await getPlays(qk);
      const mine = plays.find((p) => p.key === key);
      return send(res, 200, {
        status: 'live',
        total: quiz.questions.length,
        hasDeep: !!quiz.deepCut,
        started: !!mine,
        done: !!mine?.done,
        board: leaderboard(quiz, plays),
        review: mine?.done ? review(quiz, mine, plays) : null,
        source: quiz.source,
      });
    }

    const quiz = await getQuiz(qk);
    if (!quiz || quiz.status !== 'live') return send(res, 400, { error: 'The quiz is not ready yet.' });
    const plays = await getPlays(qk);
    let play = plays.find((p) => p.key === key);

    if (b.action === 'next') {
      if (!play) {
        play = { key, name, startedAt: Date.now(), i: 0, servedAt: Date.now(), answers: [], streak: 0, deep: null, done: false };
        await savePlay(qk, key, play);
      }
      if (play.done) return send(res, 200, { type: 'done' });
      return send(res, 200, publicQuestion(quiz, play));
    }

    if (!play || play.done) return send(res, 400, { error: 'Start the quiz first.' });

    if (b.action === 'answer') {
      const i = Number(b.i);
      if (i !== play.i || i >= quiz.questions.length) return send(res, 409, { error: 'Out of sync. Reloading the question.', resync: true });
      const ms = Date.now() - play.servedAt;
      const q = quiz.questions[i];
      const timedOut = ms > Q_MS + GRACE_MS;
      const choice = timedOut ? -1 : Number(b.choice);
      const correct = choice === q.answer;
      play.streak = correct ? (play.streak || 0) + 1 : 0;
      const points = pointsFor(correct, Math.min(ms, Q_MS), play.streak);
      play.answers.push({ choice, correct, ms: Math.min(ms, Q_MS + GRACE_MS), points, timedOut });
      play.i += 1;
      play.servedAt = Date.now();
      if (play.i >= quiz.questions.length && !quiz.deepCut) { play.done = true; play.finishedAt = Date.now(); }
      await savePlay(qk, key, play);
      return send(res, 200, { correct, timedOut, answer: q.answer, explain: q.explain, points, streak: play.streak, depth: depthSoFar(play), done: play.done });
    }

    if (b.action === 'deep') {
      if (play.i < quiz.questions.length || !quiz.deepCut || play.deep) return send(res, 409, { error: 'Out of sync.', resync: true });
      const ms = Date.now() - play.servedAt;
      const text = ms > DEEP_MS + GRACE_MS ? '' : String(b.text || '').trim().slice(0, 80);
      const match = text ? matchDeep(text, quiz.deepCut.answers) : '';
      play.deep = { text, match, ms };
      play.done = true;
      play.finishedAt = Date.now();
      await savePlay(qk, key, play);
      const all = await getPlays(qk);
      return send(res, 200, { match, valid: !!match, points: deepPoints(match, all), depth: depthSoFar(play) + deepPoints(match, all), done: true });
    }

    send(res, 400, { error: 'Unknown action.' });
  } catch (e) { fail(res, e); }
}
