// POST /api/quiz — "Opening Weekend", the post-movie quiz. Questions come one at a time and are
// graded here, so answers never reach the browser early and refreshing doesn't stop the clock.
//   { action: 'status', name, at, movieId? }      quiz state (writes the quiz the first time if needed)
//   { action: 'next',   name, at, movieId? }      your current question
//   { action: 'answer', name, at, movieId?, i, choice }   choice: index, or a list of indexes for "order"
//   { action: 'wager',  name, at, movieId?, amount }      double or nothing, before the deep cut
//   { action: 'deep',   name, at, movieId?, text }        the open "deep cut" finale
// In a recommendation month everyone watched a different movie, so send movieId too.
// Scores are box office: points / 10 = millions of dollars.
import { K, redis, pipeline, hashEntries, parseMeta, nowLocal, body, send, fail, cleanName, slug } from './_lib.js';
import { generateQuiz } from './quizgen.js';

export const LIMITS = { mc: 20000, cast: 15000, friend: 15000, tf: 10000, order: 30000, deep: 30000 };
export const Q_MS = LIMITS.mc;
const GRACE_MS = 1500;

// Right answer: 100, plus up to 100 more for speed. Three or more right in a row: +50 each.
export function pointsFor(correct, ms, streak, limit = Q_MS) {
  if (!correct) return 0;
  const left = Math.max(0, limit - ms) / limit;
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

const answerPoints = (play) => (play.answers || []).reduce((t, a) => t + (a?.points || 0), 0);
const scoredSteps = (play) => (play.seq || []).filter((s) => s.src === 'q' || s.src === 'f').length;

export function totalFor(play, plays) {
  let t = answerPoints(play);
  if (play.deep) {
    t += deepPoints(play.deep.match, plays);
    const w = play.deep.wager || 0;
    t += play.deep.match ? w : -w;
  }
  return Math.max(0, t);
}

export function leaderboard(quiz, plays) {
  return plays
    .map((p) => {
      const seq = p.seq || legacySeq(quiz);
      return {
        key: p.key, name: p.name, done: !!p.done,
        correct: (p.answers || []).filter((a) => a && a.correct).length,
        total: seq.filter((s) => s.src === 'q' || s.src === 'f').length,
        deepMatch: p.deep?.match || '', deepText: p.deep?.text || '',
        deepRare: !!p.deep?.match && plays.filter((x) => x.deep?.match === p.deep.match).length <= 1,
        wager: p.deep?.wager || 0,
        depth: totalFor(p, plays),
        max: maxScore({ ...p, seq }, quiz),
      };
    })
    .sort((a, b) => b.depth - a.depth);
}
export const maxScore = (play, quiz) => 200 * scoredSteps(play) + (quiz.deepCut ? 300 : 0);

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

// ---------- the order of play ----------
// Old quizzes (multiple choice only) play straight through, then the deep cut.
function legacySeq(quiz) {
  return [...quiz.questions.map((_, i) => ({ src: 'q', i })), ...(quiz.deepCut ? [{ src: 'deep' }] : [])];
}

// Two questions about the club, built from the ratings and hot takes other people left.
const starsLabel = (v) => `${'★'.repeat(Math.floor(v))}${v % 1 ? '½' : ''} (${v})`;
async function friendQuestions(pickAt, movieId, playerKey, members) {
  const flat = await redis('HGETALL', K.reviews);
  const rs = hashEntries(flat)
    .filter(([k]) => k.split('|')[0] === String(pickAt))
    .map(([k, v]) => ({ key: k.split('|')[1], ...v }))
    .filter((r) => r.key !== playerKey && r.watched && r.stars);
  const out = [];
  const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const rater = shuffle(rs)[0];
  if (rater) {
    const right = rater.stars;
    const pool = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].filter((v) => v !== right);
    const near = pool.sort((a, b) => Math.abs(a - right) - Math.abs(b - right)).slice(0, 5);
    const opts = shuffle([right, ...shuffle(near).slice(0, 3)]);
    out.push({ type: 'friend', kind: 'friends', q: `How many stars did ${rater.name} give it?`, options: opts.map(starsLabel), answer: opts.indexOf(right),
      explain: `${rater.name} gave it ${right} stars.` });
  }
  const taker = shuffle(rs.filter((r) => r.take && r.take.length >= 6))[0];
  const names = shuffle(members.filter((m) => slug(m) !== playerKey));
  if (taker && names.length >= 2) {
    const opts = shuffle(names.slice(0, 4).includes(taker.name) ? names.slice(0, 4) : [taker.name, ...names.filter((n) => n !== taker.name).slice(0, 3)]);
    out.push({ type: 'friend', kind: 'friends', q: `Who said this? “${taker.take}”`, options: opts, answer: opts.indexOf(taker.name),
      explain: `That was ${taker.name}.` });
  }
  return out;
}

function stepQuestion(quiz, play, step) {
  if (step.src === 'q') return quiz.questions[step.i];
  if (step.src === 'f') return play.friends[step.i];
  return null;
}

function publicStep(quiz, play) {
  const step = play.seq[play.i];
  const score = runningScore(play);
  const n = play.seq.filter((s) => s.src === 'q' || s.src === 'f').length;
  const num = play.seq.slice(0, play.i + 1).filter((s) => s.src === 'q' || s.src === 'f').length;
  if (!step) return { type: 'done' };
  if (step.src === 'wager') return { type: 'wager', i: play.i, bank: score, q: quiz.deepCut.q };
  if (step.src === 'deep') {
    return { type: 'deep', i: play.i, q: quiz.deepCut.q, limitMs: LIMITS.deep, wager: play.wager || 0,
      remainingMs: Math.max(0, LIMITS.deep - (Date.now() - play.servedAt)), score };
  }
  const q = stepQuestion(quiz, play, step);
  const type = q.type || 'mc';
  const limit = LIMITS[type] || Q_MS;
  const base = { type, i: play.i, num, total: n, kind: q.kind, q: q.q, limitMs: limit,
    remainingMs: Math.max(0, limit - (Date.now() - play.servedAt)), streak: play.streak || 0, score,
    round: roundName(q) };
  if (type === 'tf') return { ...base, options: ['True', 'False'] };
  if (type === 'order') return { ...base, events: q.shown.map((k) => q.events[k]) };
  if (type === 'cast') return { ...base, options: q.options, images: q.images };
  return { ...base, options: q.options };
}
const roundName = (q) => ({ tf: 'Lightning round', order: 'Scene order', cast: 'Casting call', friend: 'Know your club' }[q.type]
  || (q.kind === 'beyond' ? 'Behind the camera' : 'The plot'));
const runningScore = (play) => answerPoints(play);

function reviewOf(quiz, play, plays) {
  const steps = (play.seq || legacySeq(quiz)).map((step, i) => {
    if (step.src !== 'q' && step.src !== 'f') return null;
    const q = stepQuestion(quiz, play, step);
    const type = q.type || 'mc';
    const mine = play.answers?.[i] ?? null;
    const answerText = type === 'tf' ? (q.answer ? 'True' : 'False')
      : type === 'order' ? q.events.join(' → ')
      : q.options[q.answer];
    const mineText = !mine ? '' : mine.timedOut ? 'ran out of time'
      : type === 'tf' ? (mine.choice === 0 ? 'True' : 'False')
      : type === 'order' ? `${mine.partial || 0} of 4 in the right spot`
      : q.options[mine.choice] ?? '';
    return { type, round: roundName(q), q: q.q, answerText, mineText, correct: !!mine?.correct, points: mine?.points || 0, explain: q.explain || '' };
  }).filter(Boolean);
  return {
    questions: steps,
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
    if (!pick.date || pick.date > nowLocal()) return send(res, 400, { error: 'The quiz opens after the watch date.' });
    const target = quizTarget(pick, b.movieId);
    if (!target) return send(res, 404, { error: 'That movie is not part of this month.' });
    const qk = target.at;
    // only people who watched can play
    const myRev = await redis('HGET', K.reviews, `${pick.at}|${key}`);
    try { if (myRev && JSON.parse(myRev).watched === false) return send(res, 200, { status: 'skipped', message: "You said you didn't watch this one, so the quiz is off for you. Change your rating if you did watch it." }); } catch { /* ignore */ }

    if (b.action === 'status') {
      const quiz = await ensureQuiz(target);
      if (quiz.status !== 'live') return send(res, 200, { status: quiz.status, message: quiz.message || '' });
      const plays = await getPlays(qk);
      const mine = plays.find((p) => p.key === key);
      const counts = { q: quiz.questions.length };
      return send(res, 200, {
        status: 'live',
        total: quiz.questions.length,
        rounds: [...new Set(quiz.questions.map((q) => roundName(q)))],
        hasDeep: !!quiz.deepCut,
        started: !!mine,
        done: !!mine?.done,
        board: leaderboard(quiz, plays),
        review: mine?.done ? reviewOf(quiz, mine, plays) : null,
        source: quiz.source,
        counts,
      });
    }

    const quiz = await getQuiz(qk);
    if (!quiz || quiz.status !== 'live') return send(res, 400, { error: 'The quiz is not ready yet.' });
    const plays = await getPlays(qk);
    let play = plays.find((p) => p.key === key);

    if (b.action === 'next') {
      if (!play) {
        const friends = await friendQuestions(pick.at, b.movieId, key, meta.members).catch(() => []);
        const seq = [...quiz.questions.map((_, i) => ({ src: 'q', i })), ...friends.map((_, i) => ({ src: 'f', i })),
          ...(quiz.deepCut ? [{ src: 'wager' }, { src: 'deep' }] : [])];
        play = { key, name, startedAt: Date.now(), i: 0, servedAt: Date.now(), answers: [], streak: 0, deep: null, done: false, seq, friends };
        await savePlay(qk, key, play);
      }
      if (!play.seq) play.seq = legacySeq(quiz);
      if (play.done) return send(res, 200, { type: 'done' });
      return send(res, 200, publicStep(quiz, play));
    }

    if (!play || play.done) return send(res, 400, { error: 'Start the quiz first.' });
    if (!play.seq) play.seq = legacySeq(quiz);
    const step = play.seq[play.i];
    const finishIfLast = () => { if (play.i >= play.seq.length) { play.done = true; play.finishedAt = Date.now(); } };

    if (b.action === 'answer') {
      if (Number(b.i) !== play.i || !step || (step.src !== 'q' && step.src !== 'f')) return send(res, 409, { error: 'Out of sync. Reloading the question.', resync: true });
      const q = stepQuestion(quiz, play, step);
      const type = q.type || 'mc';
      const limit = LIMITS[type] || Q_MS;
      const ms = Date.now() - play.servedAt;
      const timedOut = ms > limit + GRACE_MS;
      let correct = false, partial = 0, choice = -1, reveal;
      if (type === 'order') {
        const picks = timedOut ? [] : (Array.isArray(b.choice) ? b.choice.map(Number) : []);
        choice = picks;
        const mapped = picks.map((d) => q.shown[d]);
        partial = mapped.filter((orig, pos) => orig === pos).length;
        correct = partial === 4;
        reveal = [0, 1, 2, 3].map((orig) => q.shown.indexOf(orig)); // display indexes in the right order
      } else {
        choice = timedOut ? -1 : Number(b.choice);
        correct = type === 'tf' ? (choice === 0) === q.answer && choice >= 0 : choice === q.answer;
        reveal = type === 'tf' ? (q.answer ? 0 : 1) : q.answer;
      }
      play.streak = correct ? (play.streak || 0) + 1 : 0;
      let points = pointsFor(correct, Math.min(ms, limit), play.streak, limit);
      if (type === 'order' && !correct) points = 25 * partial;
      play.answers[play.i] = { choice, correct, partial, ms: Math.min(ms, limit + GRACE_MS), points, timedOut };
      play.i += 1;
      play.servedAt = Date.now();
      finishIfLast();
      await savePlay(qk, key, play);
      return send(res, 200, { correct, partial, timedOut, answer: reveal, explain: q.explain, points, streak: play.streak, score: runningScore(play), done: play.done });
    }

    if (b.action === 'wager') {
      if (!step || step.src !== 'wager') return send(res, 409, { error: 'Out of sync.', resync: true });
      const bank = runningScore(play);
      play.wager = Math.max(0, Math.min(bank, Math.round(Number(b.amount) || 0)));
      play.answers[play.i] = null;
      play.i += 1;
      play.servedAt = Date.now();
      await savePlay(qk, key, play);
      return send(res, 200, { ok: true, wager: play.wager });
    }

    if (b.action === 'deep') {
      if (!step || step.src !== 'deep' || !quiz.deepCut) return send(res, 409, { error: 'Out of sync.', resync: true });
      const ms = Date.now() - play.servedAt;
      const text = ms > LIMITS.deep + GRACE_MS ? '' : String(b.text || '').trim().slice(0, 80);
      const match = text ? matchDeep(text, quiz.deepCut.answers) : '';
      play.deep = { text, match, ms, wager: play.wager || 0 };
      play.i += 1;
      finishIfLast();
      play.done = true;
      play.finishedAt = play.finishedAt || Date.now();
      await savePlay(qk, key, play);
      const all = (await getPlays(qk)).map((p) => (p.key === key ? play : p));
      const dp = deepPoints(match, all);
      return send(res, 200, { match, valid: !!match, points: dp, wager: play.deep.wager, score: totalFor(play, all), done: true });
    }

    send(res, 400, { error: 'Unknown action.' });
  } catch (e) { fail(res, e); }
}
