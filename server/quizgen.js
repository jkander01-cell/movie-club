// Writes a movie quiz.
//   1. Plot: the "Plot" (or Synopsis/Premise) section of the film's English Wikipedia article,
//      found through TMDB -> Wikidata -> Wikipedia, or a Wikipedia search as a fallback.
//      The organizer can paste a plot summary instead.
//   2. Facts for the "beyond the film" questions: director and cast from TMDB, plus a few other
//      films each of them made, so those questions come from data instead of the model's memory.
//   3. Google's Gemini API (free tier) turns that into 8 plot questions, 2 beyond-the-film questions
//      and one open "deep cut" question with a list of accepted answers.
import { tmdb } from './_lib.js';

const UA = { 'User-Agent': 'our-cool-ass-movie-club/1.0 (majordudemedia.com)' };
// Model names change over time; the first one that answers is used. Set GEMINI_MODEL to pin one.
const MODELS = [process.env.GEMINI_MODEL, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean);
const PLOT_SECTIONS = /^(plot|synopsis|premise|story|plot summary|summary)$/i;

async function wikiTitleFor(movie) {
  // TMDB -> Wikidata -> English Wikipedia
  try {
    const ext = await tmdb(`/movie/${movie.id}/external_ids`);
    if (ext.wikidata_id) {
      const r = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ext.wikidata_id}&props=sitelinks&sitefilter=enwiki&format=json`, { headers: UA });
      const j = await r.json();
      const t = j.entities?.[ext.wikidata_id]?.sitelinks?.enwiki?.title;
      if (t) return t;
    }
  } catch { /* fall through to search */ }
  try {
    const q = `${movie.title} ${movie.year || ''} film`;
    const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=3&format=json&srsearch=${encodeURIComponent(q)}`, { headers: UA });
    const j = await r.json();
    const hit = (j.query?.search || []).find((s) => /film/i.test(s.title) || s.title.toLowerCase() === movie.title.toLowerCase());
    return hit?.title || j.query?.search?.[0]?.title || '';
  } catch { return ''; }
}

export async function wikipediaPlot(movie) {
  const title = await wikiTitleFor(movie);
  if (!title) return { title: '', url: '', plot: '' };
  const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(title)}`, { headers: UA });
  const j = await r.json();
  const page = Object.values(j.query?.pages || {})[0] || {};
  const text = page.extract || '';
  // split the plain-text article into "== Heading ==" sections and keep the plot one
  let plot = '';
  const parts = text.split(/\n(?===[^=])/);
  for (const part of parts) {
    const m = part.match(/^==\s*([^=]+?)\s*==\s*\n([\s\S]*)$/);
    if (m && PLOT_SECTIONS.test(m[1].trim())) { plot = m[2].replace(/\n===[^=]+===\n/g, '\n').trim(); break; }
  }
  const pageTitle = page.title || title;
  return { title: pageTitle, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`, plot: plot.slice(0, 12000) };
}

export async function filmFacts(movie) {
  const [d, credits] = await Promise.all([tmdb(`/movie/${movie.id}`), tmdb(`/movie/${movie.id}/credits`)]);
  const directors = (credits.crew || []).filter((c) => c.job === 'Director').slice(0, 2);
  const writers = (credits.crew || []).filter((c) => /Screenplay|Writer/.test(c.job)).slice(0, 3).map((c) => c.name);
  const composer = (credits.crew || []).find((c) => c.job === 'Original Music Composer')?.name || '';
  const dop = (credits.crew || []).find((c) => c.job === 'Director of Photography')?.name || '';
  const cast = (credits.cast || []).slice(0, 10).map((c) => ({ id: c.id, name: c.name, character: c.character, profile: c.profile_path || '' }));
  // other films by the director and the top 3 actors
  const people = [...directors.map((p) => ({ ...p, role: 'director' })), ...cast.slice(0, 3).map((p) => ({ ...p, role: 'actor' }))];
  const filmographies = await Promise.all(people.map(async (p) => {
    try {
      const mc = await tmdb(`/person/${p.id}/movie_credits`);
      const list = (p.role === 'director' ? (mc.crew || []).filter((c) => c.job === 'Director') : (mc.cast || []))
        .filter((m) => m.id !== movie.id && m.release_date && (m.vote_count || 0) > 200)
        .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0))
        .slice(0, 8)
        .map((m) => `${m.title} (${m.release_date.slice(0, 4)})${p.role === 'actor' && m.character ? ` as ${m.character}` : ''}`);
      return { name: p.name, role: p.role, films: list };
    } catch { return { name: p.name, role: p.role, films: [] }; }
  }));
  return {
    title: d.title,
    year: (d.release_date || '').slice(0, 4),
    tagline: d.tagline || '',
    overview: d.overview || '',
    runtime: d.runtime || null,
    genres: (d.genres || []).map((g) => g.name),
    directors: directors.map((p) => p.name),
    writers, composer, dop, cast, filmographies,
  };
}

function buildPrompt(facts, plot) {
  return `You are writing a fun quiz for a group of friends who just watched a movie together at their movie club.

MOVIE: ${facts.title} (${facts.year})
Directed by: ${facts.directors.join(', ') || 'unknown'}
Written by: ${facts.writers.join(', ') || 'unknown'}
Music: ${facts.composer || 'unknown'} | Cinematography: ${facts.dop || 'unknown'} | Runtime: ${facts.runtime || '?'} min
Cast (actor as character): ${facts.cast.map((c) => `${c.name} as ${c.character || '?'}`).join('; ')}

OTHER FILMS BY THE PEOPLE INVOLVED (use only these for outside-the-film questions):
${facts.filmographies.map((f) => `- ${f.name} (${f.role}): ${f.films.join('; ') || 'none listed'}`).join('\n')}

PLOT SUMMARY (the only source for plot questions):
"""
${plot}
"""

Write the quiz as JSON in exactly this shape:
{
  "questions": [
    { "type": "mc", "kind": "plot", "q": "question", "options": ["A", "B", "C", "D"], "answer": 0, "explain": "one short sentence" },
    { "type": "tf", "kind": "plot", "q": "a statement about the film", "answer": true, "explain": "one short sentence" },
    { "type": "order", "kind": "plot", "q": "Put these moments in order", "events": ["first", "second", "third", "fourth"], "explain": "one short sentence" }
  ],
  "deepCut": { "q": "open question with many correct answers", "answers": ["accepted answer", "..."], "explain": "one short sentence" }
}

Rules:
- Exactly 11 questions, in this order:
  1. Five "mc" questions with "kind": "plot", in the order things happen in the film, from the opening to the ending. The last one is about the ending.
  2. Three "tf" questions with "kind": "plot": statements a careful viewer can judge true or false. Mix true and false (at least one of each). Make the false ones plausible: change one detail of something that really happens.
  3. One "order" question: 4 short moments from the film (each under 12 words), listed in the order they happen. Spread them across the film.
  4. Two "mc" questions with "kind": "beyond", about the director, writers or actors and their OTHER films, using only the facts listed above.
- Plot questions must be answerable from the plot summary alone. Ask about specific moments, choices, places, objects and reveals. Mix easy and hard.
- Each "mc" question has exactly 4 options, one clearly correct, three plausible but wrong (use real names and details from the film for wrong options where possible). "answer" is the index (0-3) of the correct option.
- Keep questions under 25 words and options under 8 words. Be playful but clear. No trick questions, no "all of the above".
- "deepCut" is one open question that has many valid answers from the film, like naming a character, a place they go, or an object that matters. List every valid answer you can find (at least 6), using the names exactly as written in the plot summary or cast list, including common short forms (first names, last names).
- Never invent facts that are not in the material above.
Return only the JSON.`;
}

// Free models get busy. On "high demand" or server errors, wait and retry, then try the next model.
const BUSY = /high demand|overloaded|unavailable|try again later|resource.*exhausted/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGemini(prompt) {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY
    || process.env.GEMINI_KEY || process.env.GOOGLE_AI_API_KEY;
  if (!key) throw new Error('No Gemini key found in Vercel (looked for GEMINI_API_KEY, GOOGLE_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, GEMINI_KEY). Get a free key at aistudio.google.com.');
  const started = Date.now();
  let lastErr = null;
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() - started > 45000) break; // stay inside the function's time limit
      let r, j;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.6 },
          }),
        });
        j = await r.json().catch(() => ({}));
      } catch (e) { lastErr = e; await sleep(1500); continue; }
      if (r.status === 404) { lastErr = new Error(`Model ${model} not found`); break; }
      const msg = j.error?.message || '';
      if (r.ok) {
        const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
        if (text) return { text, model };
        lastErr = new Error('Gemini returned an empty answer.');
        continue;
      }
      if (r.status === 400 || r.status === 401 || r.status === 403) throw new Error(msg || `Gemini said ${r.status}. Check the API key in Vercel.`);
      lastErr = new Error(msg || `Gemini said ${r.status}`);
      if (r.status === 429 && !BUSY.test(msg)) break;         // this model's quota is used up: try the next one
      if (r.status >= 500 || r.status === 429 || BUSY.test(msg)) { await sleep(attempt === 0 ? 2500 : 0); continue; }
      break;
    }
  }
  const busy = lastErr && (BUSY.test(lastErr.message) || /429|5\d\d/.test(lastErr.message));
  throw new Error(busy ? "Google's free AI models are all busy right now. The site will try again on its own in a couple of minutes." : (lastErr?.message || 'No Gemini model answered.'));
}

const shuffleIdx = (n) => {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

// Check the model's JSON and shuffle answer positions (models like to put the right answer first).
export function cleanQuiz(raw) {
  let j = raw;
  if (typeof raw === 'string') {
    const s = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
    j = JSON.parse(s);
  }
  const txt = (v, n) => String(v ?? '').trim().slice(0, n);
  const questions = (Array.isArray(j.questions) ? j.questions : [])
    .map((x) => {
      const kind = x.kind === 'beyond' ? 'beyond' : 'plot';
      const q = txt(x.q, 300);
      const explain = txt(x.explain, 300);
      const type = x.type || (Array.isArray(x.options) ? 'mc' : typeof x.answer === 'boolean' ? 'tf' : Array.isArray(x.events) ? 'order' : '');
      if (!q && type !== 'order') return null;
      if (type === 'tf') {
        const answer = x.answer === true || x.answer === 'true' ? true : x.answer === false || x.answer === 'false' ? false : null;
        return answer === null ? null : { type: 'tf', kind, q, answer, explain };
      }
      if (type === 'order') {
        const events = (Array.isArray(x.events) ? x.events : []).map((e) => txt(e, 140)).filter(Boolean);
        if (events.length !== 4 || new Set(events).size !== 4) return null;
        return { type: 'order', kind, q: q || 'Put these moments in order', events, shown: shuffleIdx(4), explain };
      }
      const options = (Array.isArray(x.options) ? x.options : []).map((o) => txt(o, 120)).filter(Boolean);
      const answer = Number(x.answer);
      if (options.length !== 4 || !(answer >= 0 && answer < 4) || new Set(options).size !== 4) return null;
      const order = shuffleIdx(4);
      return { type: 'mc', kind, q, options: order.map((i) => options[i]), answer: order.indexOf(answer), explain };
    })
    .filter(Boolean)
    .slice(0, 14);
  if (questions.length < 5) throw new Error('The quiz came back incomplete. Try regenerating.');
  let deepCut = null;
  if (j.deepCut?.q && Array.isArray(j.deepCut.answers)) {
    const answers = [...new Set(j.deepCut.answers.map((a) => String(a).trim()).filter((a) => a && a.length <= 80))].slice(0, 60);
    if (answers.length >= 3) deepCut = { q: txt(j.deepCut.q, 300), answers, explain: txt(j.deepCut.explain, 300) };
  }
  return { questions, deepCut };
}

// "Who played who": built straight from TMDB's cast list and photos, no AI involved.
export function castQuestion(facts) {
  const cast = (facts.cast || []).filter((c) => c.character && c.profile && !/^(himself|herself|themselves|self)$/i.test(c.character)).slice(0, 8);
  if (cast.length < 4) return null;
  const target = cast[Math.floor(Math.random() * Math.min(4, cast.length))];
  const others = cast.filter((c) => c.id !== target.id).sort(() => Math.random() - 0.5).slice(0, 3);
  const opts = [target, ...others].sort(() => Math.random() - 0.5);
  return {
    type: 'cast', kind: 'beyond',
    q: `Who played ${target.character.split('/')[0].trim()}?`,
    options: opts.map((c) => c.name),
    images: opts.map((c) => c.profile),
    answer: opts.indexOf(target),
    explain: `${target.name} played ${target.character}.`,
  };
}

export async function generateQuiz(movie, pastedPlot) {
  const facts = await filmFacts(movie);
  let source;
  if (pastedPlot && pastedPlot.trim().length > 200) {
    source = { kind: 'pasted', title: '', url: '', plot: pastedPlot.trim().slice(0, 12000) };
  } else {
    const w = await wikipediaPlot(movie).catch(() => ({ title: '', url: '', plot: '' }));
    source = { kind: 'wikipedia', ...w };
  }
  const words = source.plot.split(/\s+/).filter(Boolean).length;
  if (words < 150) {
    const err = new Error(source.plot
      ? `Wikipedia's plot summary for this film is too short (${words} words) to write a good quiz yet. Paste a summary on the organizer page.`
      : "Couldn't find a plot summary on Wikipedia for this film yet. Paste one on the organizer page.");
    err.code = 'NEEDS_PLOT';
    throw err;
  }
  const { text, model } = await callGemini(buildPrompt(facts, source.plot));
  const quiz = cleanQuiz(text);
  const cast = castQuestion(facts);
  if (cast) {
    // slot it in before the "beyond the film" questions
    const at = quiz.questions.findIndex((q) => q.kind === 'beyond');
    quiz.questions.splice(at < 0 ? quiz.questions.length : at, 0, cast);
  }
  return {
    ...quiz,
    source: { kind: source.kind, title: source.title, url: source.url, words },
    model,
    createdAt: Date.now(),
  };
}
