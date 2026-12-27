import { $, esc, api, store, posterImg, label, movieSearch, announcement } from './common.js';

let state = { meta: { theme: '', members: [], turn: 0 }, picker: '', round: null, votes: [], dates: [], dateVotes: [], deadline: '', pastDeadline: false, now: '', picks: [], watchlists: [], letterboxd: {}, reviews: [], outings: [], quizzes: {}, recs: [], recChoices: [] };
const diaries = {};   // letterboxd username -> { entries, error, at }
let draft = null;   // options the picker is lining up, before opening the vote
let viewing = '';   // whose watchlist is shown (slug)
let me = store.get('mdm_name');

const slug = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const myKey = () => slug(me);
const isPicker = () => !!me && myKey() === slug(state.picker);
const sameMovie = (a, b) => (a.id ? a.id === b.id : a.title === b.title);

function setMe(name) {
  me = name;
  store.set('mdm_name', me);
  viewing = myKey();
  draft = null;
  render();
}

async function load() {
  try {
    state = await api('/api/state');
    render();
    loadDiaries();
  } catch (e) {
    $('#month').innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

function render() {
  renderWho();
  renderLetterboxd();
  renderTheme();
  renderLatest();
  renderMonth();
  renderWatch();
  renderPast();
  renderRecent();
  renderReview();
  renderQuizCard();
  renderStats();
  renderPlans();
  renderTodo();
  hydrateInfo();
}

// ---------- who are you ----------
function renderWho() {
  const members = state.meta.members;
  for (const wrap of [$('#whoWrap'), $('#welcomeWho')]) {
    if (!wrap || (document.activeElement && wrap.contains(document.activeElement))) continue;
    if (members.length) {
      wrap.innerHTML = `<select class="who-sel"><option value="">Pick your name…</option>${members.map((m) =>
        `<option ${slug(m) === myKey() ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`;
      wrap.querySelector('select').onchange = (e) => setMe(e.target.value);
    } else {
      wrap.innerHTML = `<input class="who-sel" maxlength="40" placeholder="Your name" value="${esc(me)}">`;
      wrap.querySelector('input').onchange = (e) => setMe(e.target.value.trim());
    }
  }
  $('#youBtn').textContent = me ? `You: ${me} ▾` : 'Pick your name ▾';
  $('#welcome').classList.toggle('hidden', !!me);
}
$('#youBtn').addEventListener('click', () => $('#youPanel').classList.toggle('hidden'));
$('#youDone').addEventListener('click', () => $('#youPanel').classList.add('hidden'));
for (const id of ['#howBtn1', '#howBtn2']) $(id).addEventListener('click', () => $('#howModal').classList.remove('hidden'));
$('#howClose').addEventListener('click', () => $('#howModal').classList.add('hidden'));
$('#howModal').addEventListener('click', (e) => { if (e.target.id === 'howModal') $('#howModal').classList.add('hidden'); });

function renderTheme() {
  const t = state.meta.theme;
  $('#themeCard').classList.toggle('hidden', !t);
  $('#themeText').textContent = t;
}

// ---------- latest winner ----------
function renderLatest() {
  const p = state.picks[0];
  const el = $('#latest');
  el.classList.toggle('hidden', !p);
  if (!p) return;
  if (p.mode === 'recommend') {
    el.innerHTML = `<h2>Last month</h2>
      ${p.date ? `<div class="when">Meet up ${esc(fmtDate(p.date))} <a href="${calendarLink({ ...p, title: 'recommendation night' })}" target="_blank" rel="noopener">Add to calendar</a></div>` : '<p class="note">No meet-up date set.</p>'}
      ${(p.assignments || []).map((a) => `<div class="row">${posterImg(a.movie)}<div class="grow"><div class="t">${esc(a.name)} watches ${esc(label(a.movie))}</div>
        <small>recommended by ${esc(a.fromName)}${a.why ? `: “${esc(a.why)}”` : ''}</small></div></div>`).join('')}`;
    return;
  }
  el.innerHTML = `<h2>Last movie</h2>
    <div class="pick" style="align-items:flex-start">${posterImg(p, 'poster big', 'w342')}
      <div>
        <div class="title">${esc(p.title)}</div>
        <div class="note">${p.year ? esc(p.year) + ', ' : ''}${p.mode === 'random' ? `drawn from ${esc(p.by)}'s watchlist` : `${esc(p.by)}'s pick`}${p.options?.length > 1 ? `, won with ${p.votes} of ${p.totalVotes} votes${p.tie ? ' (tie broken at random)' : ''}` : ''}</div>
        ${p.date ? `<div class="when">${esc(fmtDate(p.date))} <a href="${calendarLink(p)}" target="_blank" rel="noopener">Add to calendar</a></div>` : ''}
        ${p.why ? `<div class="why">“${esc(p.why)}” <b>— ${esc(p.by)}</b></div>` : ''}
        ${infoBlock(p)}
        ${p.theme ? `<div class="tag">Theme: ${esc(p.theme)}</div>` : ''}
        <div class="btn-row"><button class="ghost small" id="copyPick">Copy for the group chat</button>
        ${p.id ? `<a class="btn ghost small" href="https://www.themoviedb.org/movie/${p.id}" target="_blank" rel="noopener">Details</a>` : ''}</div>
      </div>
    </div>`;
  $('#copyPick').onclick = async (e) => {
    const msg = announcement(p);
    try { await navigator.clipboard.writeText(msg); e.target.textContent = 'Copied!'; }
    catch { prompt('Copy this:', msg); }
  };
}

function calendarLink(p) {
  const start = new Date(p.date);
  const end = new Date(start.getTime() + ((infos[p.id]?.runtime || 120) + 30) * 60000);
  const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: `Movie club: ${p.title}`,
    dates: `${f(start)}/${f(end)}`,
    details: `${p.by}'s pick. https://majordudemedia.com`,
  });
  return 'https://calendar.google.com/calendar/render?' + q;
}

// ---------- this month: picker's options + voting ----------
function upNext() {
  const { members, turn } = state.meta;
  return members.length > 1 ? [1, 2, 3].slice(0, members.length - 1).map((i) => members[(turn + i) % members.length]) : [];
}

function renderMonth() {
  const el = $('#month');
  const { members } = state.meta;
  const round = state.round;

  if (!members.length) {
    el.innerHTML = '<p class="note">The organizer hasn\'t set up the turn order yet.</p>';
    return;
  }

  const next = upNext();
  const monthName = state.dates.length ? new Date(state.dates[0]).toLocaleString(undefined, { month: 'long' }) : '';
  $('#monthHead').textContent = monthName ? `${monthName} movie` : 'This month';
  const mode = state.meta.mode || 'vote';
  let h = deadlineBanner();
  if (mode !== 'vote') {
    h += mode === 'random' ? randomView() : recommendView();
    if (state.dates.length) h += datesView();
    h += waitingNote();
    h += `<p class="note" style="margin-bottom:0">Next month: ${mode === 'random' ? 'recommendations' : 'random draw'}.</p>`;
    el.innerHTML = h;
    wireMonth();
    wireModes();
    hydrateInfo();
    return;
  }
  h += isPicker()
    ? '<div class="turn">It\'s <b>your</b> turn to pick.</div>'
    : `<div class="turn">It's <b>${esc(state.picker)}</b>'s turn to pick.</div>`;

  if (isPicker() && (!round || draft) && !state.pastDeadline) {
    h += pickerForm();
  } else if (!round) {
    h += state.pastDeadline ? '<p class="note">The deadline passed before any movies were chosen. The organizer can set new dates.</p>' : `<p class="note">${esc(state.picker)} hasn't chosen the options yet${state.deadline && !state.pastDeadline ? `. They need to before ${esc(fmtDate(state.deadline, { weekday: 'short', hour: undefined, minute: undefined }))}` : ''}.</p>`;
  } else {
    h += votingView(round);
  }
  if (state.dates.length) h += datesView();
  h += waitingNote();
  if (next.length) h += `<p class="note" style="margin-bottom:0">Up next: ${next.map(esc).join(' → ')}, after this month: ${MODE_LABEL[state.meta.altNext || 'random']}</p>`;
  el.innerHTML = h;
  wireMonth();
  hydrateInfo();
}

function pickerForm() {
  if (!draft) {
    draft = state.round ? state.round.options.map((o) => ({ ...o })) : [];
  }
  return `<p>Choose 1 to 3 movies for everyone to vote on${state.deadline ? `, by ${esc(fmtDate(state.deadline, { weekday: 'short', hour: undefined, minute: undefined }))}` : ''}.${state.round ? ' <b>Changing your options resets the votes.</b>' : ''}</p>
    <div id="draft">${draft.map((m, i) => `<div class="row" style="align-items:flex-start">${posterImg(m)}<div class="grow"><div class="t">${esc(label(m))}</div>${seenTag(m)}${infoBlock(m)}
        <textarea class="draft-why" data-why="${i}" rows="2" maxlength="280" placeholder="Why this one? (optional)">${esc(m.why || '')}</textarea></div>
      <button class="small ghost" data-rm="${i}">Remove</button></div>`).join('') || '<div class="note">No movies yet.</div>'}</div>
    ${draft.length < 3 ? `<label for="oq">Add a movie (${draft.length}/3)</label>
      <div class="search"><input id="oq" placeholder="Search a title…" autocomplete="off"><div id="oqResults" class="results"></div></div>` : ''}
    ${ideasPanel()}
    <button id="openVote" ${draft.length ? '' : 'disabled'}>${draft.length === 1 ? "That's the one" : 'Open voting'}</button>
    ${state.round ? '<button class="ghost" id="cancelEdit">Cancel</button>' : ''}
    <div id="monthErr" class="err"></div>`;
}

function votingView(round) {
  const counts = round.options.map((_, i) => state.votes.filter((v) => v.choice === i).length);
  const mine = state.votes.find((v) => v.key === myKey());
  const movieVotes = state.votes.filter((v) => v.choice != null).length;
  const total = movieVotes || 1;
  const single = round.options.length === 1;

  let h = `<p>${esc(round.picker)} ${single ? 'picked one movie. Vote to lock it in.' : `picked ${round.options.length} options. Vote for the one you want to watch.`}</p>`;
  h += round.options.map((m, i) => `<div class="option ${mine && mine.choice === i ? 'mine' : ''}">
      ${posterImg(m, 'poster', 'w185')}
      <div class="grow">
        <div class="t">${esc(label(m))}</div>
        <div class="bar"><i style="width:${Math.round((counts[i] / total) * 100)}%"></i></div>
        <small class="note">${counts[i]} vote${counts[i] === 1 ? '' : 's'}${m.id ? `, <a href="https://www.themoviedb.org/movie/${m.id}" target="_blank" rel="noopener">details</a>` : ''}</small>
        ${seenTag(m)}
        ${m.why ? `<div class="why">“${esc(m.why)}” <b>— ${esc(round.picker)}</b></div>` : ''}
        ${infoBlock(m)}
      </div>
      <button data-vote="${i}" ${!me ? 'disabled' : ''}>${mine && mine.choice === i ? '✓ Your vote' : 'Vote'}</button>
    </div>`).join('');
  if (!me) h += '<p class="note">Pick your name at the top to vote.</p>';
  if (isPicker()) h += '<button class="ghost" id="editOptions">Change my options</button>';
  h += '<div id="monthErr" class="err"></div>';
  return h;
}

const fmtDate = (d, opts = {}) => (d ? new Date(d).toLocaleString(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...opts,
}) : '');

function datesView() {
  const mineDates = state.dateVotes.find((v) => v.key === myKey())?.dates ?? null;
  const closed = state.pastDeadline;
  const rows = state.dates.map((d, i) => {
    const who = state.dateVotes.filter((v) => v.dates.includes(i)).map((v) => v.name);
    const on = mineDates?.includes(i);
    return `<div class="date-row ${on ? 'mine' : ''}">
      <div class="grow"><div class="t">${esc(fmtDate(d))}</div>
        <small class="note">${who.length ? `${who.map(esc).join(', ')} can make it` : 'Nobody yet'}</small></div>
      ${closed ? '' : `<button class="small ${on ? '' : 'ghost'}" data-dvote="${i}" ${!me ? 'disabled' : ''}>${on ? '✓ I\'m in' : 'I can make it'}</button>`}
    </div>`;
  }).join('');
  return `<h3 class="sub">${state.meta.mode === 'recommend' ? 'Which nights work to meet up?' : 'Which nights work?'}</h3>
    ${closed ? '' : '<p class="note" style="margin-top:0">Tap every night you can make.</p>'}
    ${rows}
    ${closed ? '' : `<button class="small ghost" data-dnone="1" ${!me ? 'disabled' : ''} style="margin-top:8px">${mineDates && !mineDates.length ? '✓ I can\'t make any' : 'I can\'t make any'}</button>`}`;
}

// days between two 'YYYY-MM-DD...' strings
const daysBetween = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);

function deadlineBanner() {
  if (!state.dates.length) return '<div class="deadline muted">Dates for this month aren\'t set yet.</div>';
  const dl = state.deadline;
  const left = daysBetween(state.now, dl);
  if (state.pastDeadline) return `<div class="deadline muted">Voting closed ${esc(fmtDate(dl, { weekday: 'short', hour: undefined, minute: undefined }))}.</div>`;
  const when = fmtDate(dl, { weekday: 'long', hour: undefined, minute: undefined });
  const soon = left <= 2;
  return `<div class="deadline ${soon ? 'soon' : ''}">Vote by ${esc(when)}, ${left <= 0 ? 'today is the last day' : `${left} day${left === 1 ? '' : 's'} to go`}</div>`;
}

function waitingNote() {
  const mode = state.meta.mode || 'vote';
  const hasRound = !!state.round;
  const hasDates = state.dates.length > 0;
  if (mode === 'vote' && !hasRound && !hasDates) return '';
  if (mode === 'random' && !hasRound) return '';
  if (state.pastDeadline) return '';
  const waiting = state.meta.members.filter((m) => {
    const k = slug(m);
    const movieOk = mode === 'random' || (mode === 'vote' ? (!hasRound || state.votes.some((v) => v.key === k && v.choice != null))
      : state.recChoices.some((c) => c.key === k));
    const datesOk = !hasDates || state.dateVotes.some((v) => v.key === k);
    return !(movieOk && datesOk);
  });
  const what = mode === 'recommend' ? `has picked a movie${hasDates ? ' and voted on dates' : ''}` : mode === 'random' ? 'has voted on dates' : 'has voted';
  return `<p class="note">${waiting.length ? `Waiting on ${waiting.map(esc).join(', ')}` : 'Everyone is in'}.
    This month locks in when everyone ${what}${state.deadline ? ', or at the deadline' : ''}.</p>`;
}

// ---------- random draw + recommendation months ----------
const MODE_LABEL = { random: 'Random draw', recommend: 'Recommendations', vote: "Picker's choice" };
let reel = null;   // the spinning titles while a draw happens

// same weighting as the server: equal share per person, and shared movies count once per list, times the number of lists
const hatKey = (m) => (m.id ? `id:${m.id}` : `t:${String(m.title || '').toLowerCase().trim()}|${m.year || ''}`);
function hatOdds() {
  const picked = new Set(state.picks.filter((p) => p.id).map((p) => `id:${p.id}`));
  const members = new Set(state.meta.members.map(slug));
  const by = new Map();
  for (const w of state.watchlists) {
    if (members.size && !members.has(w.key)) continue;
    const movies = w.movies.filter((m) => !picked.has(hatKey(m)));
    for (const m of movies) {
      const k = hatKey(m);
      const e = by.get(k) || { movie: m, people: [], shares: 0 };
      if (!e.people.some((p) => p.key === w.key)) { e.people.push({ key: w.key, name: w.name }); e.shares += 1 / movies.length; }
      by.set(k, e);
    }
  }
  const list = [...by.values()].map((e) => ({ ...e, weight: e.shares * e.people.length }));
  const total = list.reduce((t, e) => t + e.weight, 0) || 1;
  return list.map((e) => ({ ...e, odds: e.weight / total })).sort((a, b) => b.odds - a.odds);
}
const pct = (x) => (x >= 0.1 ? `${Math.round(x * 100)}%` : x >= 0.01 ? `${(x * 100).toFixed(1)}%` : '<1%');

function hatPool() {
  const picked = new Set(state.picks.map((p) => p.id).filter(Boolean));
  const members = new Set(state.meta.members.map(slug));
  return state.watchlists
    .filter((w) => !members.size || members.has(w.key))
    .map((w) => ({ key: w.key, name: w.name, movies: w.movies.filter((m) => !picked.has(m.id)) }))
    .filter((w) => w.movies.length);
}

function randomView() {
  const round = state.round;
  if (round && round.mode === 'random') {
    const m = round.options[0];
    return `<div class="drawn">${posterImg(m, 'poster big', 'w342')}
      <div class="grow"><div class="note">Out of the hat</div>
        <div class="title">${esc(label(m))}</div>
        <div class="note">From ${esc(round.drawnFrom)}'s watchlist${round.shared > 1 ? 's' : ''}. ${esc(round.drawnBy)} drew it${round.odds ? `, with a ${pct(round.odds)} chance` : ''}.</div>
        ${seenTag(m)}${infoBlock(m)}
      </div></div>`;
  }
  const pool = hatPool();
  const odds = hatOdds();
  const total = odds.length;
  const shared = odds.filter((e) => e.people.length > 1);
  if (reel) return `<div class="reel"><div class="reel-title">${esc(reel)}</div><div class="note">Drawing…</div></div><div id="monthErr" class="err"></div>`;
  return `<p>This month's movie comes out of a hat filled with everyone's watchlists. Anything more than one of you wants to see has much better odds.</p>
    <div class="hat">${pool.length ? pool.map((p) => `<span class="chip on small-chip">${esc(p.name)} ${p.movies.length}</span>`).join('') : '<span class="note">The hat is empty. Add some movies to your watchlist and they go in.</span>'}</div>
    ${shared.length ? `<div class="shared-box"><div class="k">Wanted by more than one of you</div>${shared.slice(0, 6).map((e) => `<div class="odds-row"><span class="t">${esc(label(e.movie))}</span>
      <span class="note">${e.people.map((p) => esc(p.name)).join(' + ')}</span><span class="pct">${pct(e.odds)}</span></div>`).join('')}</div>` : ''}
    ${total > 1 ? `<details class="lb odds"><summary><span class="who">Odds for every movie</span><span class="note">${total} movies in the hat</span></summary><div class="lb-body">
      ${odds.map((e) => `<div class="odds-row"><span class="t">${esc(e.movie.title)}</span><span class="note">${e.people.map((p) => esc(p.name)).join(' + ')}</span><span class="pct">${pct(e.odds)}</span></div>`).join('')}
    </div></details>` : ''}
    ${total ? `<button id="drawBtn" class="big" ${!me || state.pastDeadline ? 'disabled' : ''}>Draw the movie</button>
      <p class="note">One draw a month, and anyone can do it. Everyone gets an equal share of the hat, however long their list is.${me ? '' : ' Pick your name at the top first.'}</p>` : ''}
    <div id="monthErr" class="err"></div>`;
}

function recommendView() {
  const mine = state.recs.find((r) => r.key === myKey());
  const myChoice = state.recChoices.find((c) => c.key === myKey());
  const others = state.recs.filter((r) => r.key !== myKey());
  const chosenBy = (fromKey, m) => state.recChoices.filter((c) => c.fromKey === fromKey && (m.id ? c.movie.id === m.id : c.movie.title === m.title)).map((c) => c.name);
  let h = `<p>This month you each watch something different. Recommend a movie you love, then pick one that someone else recommended.</p>`;

  // 1. your recommendations
  h += `<h3 class="sub">Your recommendations, ${mine?.movies.length || 0} of 3</h3>`;
  h += (mine?.movies || []).map((m) => `<div class="row">${posterImg(m)}<div class="grow"><div class="t">${esc(label(m))}</div>
      ${m.why ? `<small>“${esc(m.why)}”</small>` : ''}
      ${chosenBy(myKey(), m).length ? `<small><b>${chosenBy(myKey(), m).map(esc).join(', ')}</b> chose this one</small>` : ''}</div>
      <button class="small ghost" data-unrec="${m.id || ''}" data-title="${esc(m.title)}">Remove</button></div>`).join('');
  if ((mine?.movies.length || 0) < 3 && me) {
    h += `${recDraft ? `<div class="chosen">${posterImg(recDraft)}<div class="grow"><div class="t">${esc(label(recDraft))}</div>
        <textarea id="recWhy" rows="2" maxlength="280" placeholder="Sell it in a sentence (optional)"></textarea></div></div>
        <button id="recAdd">Recommend it</button> <button class="ghost" id="recCancel">Cancel</button>`
      : `<div class="search"><input id="rq" placeholder="Search for a movie you love" autocomplete="off"><div id="rqResults" class="results"></div></div>`}`;
  }

  // 2. pick one to watch
  h += `<h3 class="sub">Pick one to watch</h3>`;
  if (myChoice) {
    h += `<div class="my-choice">${posterImg(myChoice.movie)}<div class="grow"><div class="note">You're watching</div>
      <div class="t">${esc(label(myChoice.movie))}</div><small>recommended by <b>${esc(myChoice.fromName)}</b>${myChoice.why ? `: “${esc(myChoice.why)}”` : ''}</small>
      ${infoBlock(myChoice.movie)}</div></div>
      <button class="small ghost" id="unchoose">Change my pick</button>`;
  } else {
    const list = others.flatMap((r) => r.movies.map((m) => ({ ...m, fromKey: r.key, fromName: r.name })));
    h += list.length ? list.map((m, i) => `<div class="rec-opt">${posterImg(m)}
        <div class="grow"><div class="t">${esc(label(m))}</div>
          <small>from <b>${esc(m.fromName)}</b>${m.why ? `: “${esc(m.why)}”` : ''}</small>
          ${seenTag(m)}${infoBlock(m)}</div>
        <button class="small" data-choose="${i}" ${!me ? 'disabled' : ''}>I'll watch this</button></div>`).join('')
      : '<p class="note">Nobody else has recommended anything yet. Check back soon.</p>';
    recList = list;
  }
  const chose = state.recChoices.map((c) => `${esc(c.name)} → ${esc(c.movie.title)}`);
  if (chose.length) h += `<p class="note">${chose.join(', ')}</p>`;
  h += '<div id="monthErr" class="err"></div>';
  return h;
}
let recDraft = null;
let recList = [];

function wireModes() {
  const err = (m) => { const e = $('#monthErr'); if (e) e.textContent = m; };
  $('#drawBtn')?.addEventListener('click', async () => {
    const pool = hatOdds().map((e) => e.movie.title);
    let n = 0;
    reel = pool[0] || '…';
    renderMonth();
    const spin = setInterval(() => { reel = pool[Math.floor(Math.random() * pool.length)]; const t = document.querySelector('.reel-title'); if (t) t.textContent = reel; n += 1; }, 90);
    try {
      const [r] = await Promise.all([api('/api/month', { action: 'draw', name: me }), new Promise((ok) => setTimeout(ok, 2200))]);
      clearInterval(spin);
      reel = null;
      await load();
      if (r.closed) $('#latest').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { clearInterval(spin); reel = null; renderMonth(); err(e.message); }
  });
  if ($('#rq')) movieSearch($('#rq'), $('#rqResults'), (m) => { recDraft = m; renderMonth(); $('#recWhy')?.focus(); });
  $('#recCancel')?.addEventListener('click', () => { recDraft = null; renderMonth(); });
  $('#recAdd')?.addEventListener('click', async () => {
    try { await api('/api/month', { action: 'recommend', name: me, movie: recDraft, why: $('#recWhy').value }); recDraft = null; await load(); }
    catch (e) { err(e.message); }
  });
  document.querySelectorAll('[data-unrec]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('/api/month', { action: 'unrecommend', name: me, movie: { id: Number(b.dataset.unrec) || null, title: b.dataset.title } }); await load(); }
    catch (e) { err(e.message); }
  }));
  document.querySelectorAll('[data-choose]').forEach((b) => b.addEventListener('click', async () => {
    const m = recList[+b.dataset.choose];
    try {
      const r = await api('/api/month', { action: 'choose', name: me, fromKey: m.fromKey, movie: { id: m.id, title: m.title } });
      await load();
      if (r.closed) $('#latest').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { err(e.message); }
  }));
  $('#unchoose')?.addEventListener('click', async () => {
    try { await api('/api/month', { action: 'unchoose', name: me }); await load(); } catch (e) { err(e.message); }
  });
}

function wireMonth() {
  const err = (m) => { const e = $('#monthErr'); if (e) e.textContent = m; };

  document.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
    draft.splice(+b.dataset.rm, 1); renderMonth();
  }));
  if ($('#oq')) {
    movieSearch($('#oq'), $('#oqResults'), (m) => {
      if (!draft.some((x) => sameMovie(x, m)) && draft.length < 3) draft.push(m);
      renderMonth();
      $('#oq')?.focus();
    });
  }
  $('#openVote')?.addEventListener('click', async () => {
    try {
      await api('/api/options', { name: me, movies: draft });
      draft = null;
      await load();
    } catch (e) { err(e.message); }
  });
  $('#cancelEdit')?.addEventListener('click', () => { draft = null; renderMonth(); });
  $('#editOptions')?.addEventListener('click', () => { draft = state.round.options.map((o) => ({ ...o })); renderMonth(); });
  wireIdeas();
  document.querySelectorAll('[data-why]').forEach((t) => t.addEventListener('input', () => { draft[+t.dataset.why].why = t.value; }));

  const sendDates = async (dates) => {
    try {
      const r = await api('/api/vote', { name: me, dates });
      await load();
      if (r.closed) $('#latest').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { err(e.message); }
  };
  document.querySelectorAll('[data-dvote]').forEach((b) => b.addEventListener('click', () => {
    const cur = state.dateVotes.find((v) => v.key === myKey())?.dates || [];
    const i = +b.dataset.dvote;
    sendDates(cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]);
  }));
  document.querySelector('[data-dnone]')?.addEventListener('click', () => sendDates([]));
  document.querySelectorAll('[data-vote]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const r = await api('/api/vote', { name: me, choice: +b.dataset.vote });
      await load();
      if (r.closed) $('#latest').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { err(e.message); }
  }));
}

// ---------- watchlists ----------
function alsoOn(m, ownerKey) {
  const k = hatKey(m);
  const others = state.watchlists.filter((w) => w.key !== ownerKey && w.movies.some((x) => hatKey(x) === k)).map((w) => w.name);
  return others.length ? `<div class="also">Also on ${others.map(esc).join(' and ')}'s list</div>` : '';
}

function renderWatch() {
  const mk = myKey();
  const lists = [...state.watchlists];
  if (mk && !lists.some((w) => w.key === mk)) lists.unshift({ key: mk, name: me, movies: [] });
  if (!viewing || !lists.some((w) => w.key === viewing)) viewing = mk || lists[0]?.key || '';

  $('#chips').innerHTML = lists.length
    ? lists.map((w) => `<button class="chip ${w.key === viewing ? 'on' : ''}" data-k="${esc(w.key)}">${w.key === mk ? 'Mine' : esc(w.name)}, ${w.movies.length}</button>`).join('')
    : '<span class="note">Pick your name at the top to start a watchlist.</span>';
  $('#chips').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { viewing = b.dataset.k; renderWatch(); }));

  const mine = viewing && viewing === mk;
  $('#myAdd').classList.toggle('hidden', !mine);
  const movies = lists.find((w) => w.key === viewing)?.movies || [];
  const canOffer = isPicker() && (draft || !state.round);
  $('#watchGrid').innerHTML = movies.length
    ? movies.map((m, i) => `<div class="item">${posterImg(m)}<div class="t">${esc(label(m))}</div>${alsoOn(m, viewing)}
        ${canOffer ? `<button data-a="offer" data-i="${i}">Make it an option</button>` : ''}
        ${mine ? `<button class="ghost" data-a="remove" data-i="${i}">✕</button>` : `<button class="ghost" data-a="steal" data-i="${i}">+ Mine</button>`}</div>`).join('')
    : `<div class="note">${mine ? 'Nothing here yet. Search above to add movies.' : 'This list is empty.'}</div>`;

  $('#watchGrid').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    const m = movies[+b.dataset.i];
    $('#watchErr').textContent = '';
    if (b.dataset.a === 'offer') {
      if (!draft) draft = state.round ? state.round.options.map((o) => ({ ...o })) : [];
      if (draft.length >= 3) { $('#watchErr').textContent = 'You already have 3 options.'; return; }
      if (!draft.some((x) => sameMovie(x, m))) draft.push(m);
      renderMonth();
      $('#month').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (!me) { $('#watchErr').textContent = 'Pick your name at the top first.'; return; }
    try {
      await api('/api/watchlist', { name: me, action: b.dataset.a === 'remove' ? 'remove' : 'add', movie: m });
      await load();
    } catch (e) { $('#watchErr').textContent = e.message; }
  }));
}

movieSearch($('#wq'), $('#wqResults'), async (m) => {
  $('#watchErr').textContent = '';
  try {
    await api('/api/watchlist', { name: me, action: 'add', movie: m });
    viewing = myKey();
    await load();
  } catch (e) { $('#watchErr').textContent = e.message; }
});

// ---------- history ----------
function renderPast() {
  const past = state.picks.slice(1);
  $('#pastCard').classList.toggle('hidden', !past.length);
  $('#past').innerHTML = past.map((p) => {
    const v = verdict(p);
    const mine = myReview(p);
    if (p.mode === 'recommend') {
      return `<div class="row"><div class="poster rec-poster">?</div>
        <div class="grow"><div class="t">Recommendation month</div>
        <small>${(p.assignments || []).map((a) => `${esc(a.name)}: ${esc(a.movie.title)}`).join(', ')}</small>
        ${v.n ? `<small><span class="stars">${starText(v.avg)}</span> ${v.avg.toFixed(1)} average</small>` : ''}</div>
        <div class="past-side"><small>${p.date ? new Date(p.date).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : ''}</small>
        <button class="small ghost" data-rate="${p.at}">${mine ? 'Verdict' : 'Rate it'}</button></div></div>`;
    }
    return `<div class="row">${posterImg(p)}
      <div class="grow"><div class="t">${esc(label(p))}</div>
      <small>${p.mode === 'random' ? `drawn from ${esc(p.by)}'s watchlist` : `${esc(p.by)}'s pick`}${p.options?.length > 1 ? `, beat ${p.options.filter((o) => o.title !== p.title).map((o) => esc(o.title)).join(', ')}` : ''}${p.theme ? ', ' + esc(p.theme) : ''}</small>
      ${v.n ? `<small><span class="stars">${starText(v.avg)}</span> ${v.avg.toFixed(1)} from ${v.n}</small>` : ''}</div>
      <div class="past-side"><small>${new Date(p.date || p.at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</small>
      <button class="small ghost" data-rate="${p.at}">${mine ? 'Verdict' : 'Rate it'}</button></div></div>`;
  }).join('');
  $('#past').querySelectorAll('[data-rate]').forEach((b) => b.addEventListener('click', () => {
    reviewTarget = Number(b.dataset.rate);
    reviewDraft = null;
    renderReview();
    renderQuizCard();
    $('#reviewCard').scrollIntoView({ behavior: 'smooth' });
  }));
}

// ---------- ideas for the picker ----------
const ideas = { list: null, loading: false, error: '', round: 0, services: null, note: '' };
let myServices = [];
try { myServices = JSON.parse(store.get('mdm_services') || '[]'); } catch { myServices = []; }

// Movies the picker likes: their watchlist plus well-rated or liked Letterboxd films.
function tasteSeeds() {
  const seeds = [];
  const add = (id, title) => { if (id && !seeds.some((x) => x.id === id)) seeds.push({ id, title }); };
  (state.watchlists.find((w) => w.key === myKey())?.movies || []).forEach((m) => add(m.id, m.title));
  const u = lbUser(myKey());
  (diaries[u]?.entries || []).filter((e) => e.liked || (e.rating ?? 0) >= 3.5).forEach((e) => add(e.tmdbId, e.title));
  return seeds;
}

function ideaExcludes() {
  const ids = new Set();
  (diaries[lbUser(myKey())]?.entries || []).forEach((e) => e.tmdbId && ids.add(e.tmdbId));
  state.picks.forEach((p) => p.id && ids.add(p.id));
  (draft || []).forEach((m) => m.id && ids.add(m.id));
  return [...ids];
}

function ideasPanel() {
  const seeds = tasteSeeds();
  const chosen = ideas.services ? ideas.services.filter((x) => myServices.includes(x.id)) : [];
  const logo = (p) => (p.logo ? `<img src="https://image.tmdb.org/t/p/w92${esc(p.logo)}" alt="" title="${esc(p.name)}">` : '');
  let list = '';
  if (ideas.loading) list = '<div class="note">Finding ideas…</div>';
  else if (ideas.error) list = `<div class="err">${esc(ideas.error)}</div>`;
  else if (ideas.list) {
    list = ideas.list.length
      ? ideas.list.map((m, i) => `<div class="idea">${posterImg(m)}
          <div class="grow"><div class="t">${esc(label(m))}</div>
            <small class="note">${m.because.length ? `Like ${m.because.map(esc).join(' and ')}` : 'Well reviewed'}${m.rating ? `, ★ ${m.rating.toFixed(1)}` : ''}</small>
            <div class="providers">${m.streaming.map(logo).join('')}<span class="note">${esc(m.streaming.map((p) => p.name).slice(0, 2).join(', '))}</span></div>
          </div>
          <button class="small" data-idea="${i}" ${draft.length >= 3 || draft.some((d) => d.id === m.id) ? 'disabled' : ''}>${draft.some((d) => d.id === m.id) ? 'Added' : 'Add'}</button></div>`).join('')
      : `<div class="note">No matches streaming${chosen.length ? ' on your services' : ''} this time. Try "More ideas"${chosen.length ? ' or add more services' : ''}.</div>`;
  }
  let theaterList = '';
  if (ideas.theaters?.length && !ideas.loading) {
    theaterList = `<h3 class="sub">In theaters now</h3>` + ideas.theaters.map((m, i) => `<div class="idea">${posterImg(m)}
        <div class="grow"><div class="t">${esc(label(m))}</div>
          <small class="note">${m.bam ? `<b>Playing at BAM</b>` : 'In theaters'}${m.because.length ? `, Like ${m.because.map(esc).join(' and ')}` : ''}${m.rating ? `, ★ ${m.rating.toFixed(1)}` : ''}</small></div>
        <button class="small" data-tidea="${i}" ${draft.length >= 3 || draft.some((d) => d.id === m.id) ? 'disabled' : ''}>${draft.some((d) => d.id === m.id) ? 'Added' : 'Add'}</button></div>`).join('');
  }
  return `<div class="ideas">
    <div class="ideas-head"><b>Need ideas?</b>
      <button class="small" id="getIdeas" ${ideas.loading ? 'disabled' : ''}>${ideas.list ? 'More ideas' : 'Show ideas'}</button></div>
    <p class="note" style="margin:4px 0 8px">${seeds.length
      ? `Based on ${seeds.length} movie${seeds.length === 1 ? '' : 's'} from your watchlist${lbUser(myKey()) ? ' and Letterboxd' : ''}: what's streaming, plus what's in theaters.`
      : 'Add movies to your watchlist or link Letterboxd for ideas that match your taste. For now these are well-reviewed movies that are streaming, plus what\'s in theaters.'}</p>
    <details id="svcBox" ${ideas.svcOpen ? 'open' : ''}><summary class="note">My streaming services: ${chosen.length ? esc(chosen.map((x) => x.name).join(', ')) : 'any'}</summary>
      <div class="svc">${ideas.services ? ideas.services.map((x) => `<button class="chip ${myServices.includes(x.id) ? 'on' : ''}" data-svc="${x.id}">${logo(x)}${esc(x.name)}</button>`).join('') : '<span class="note">Loading…</span>'}</div>
    </details>
    <div id="ideaList">${ideas.list ? '<h3 class="sub">Streaming</h3>' : ''}${list}${theaterList}</div>
  </div>`;
}

async function loadServices() {
  if (ideas.services) return;
  try { ideas.services = (await api('/api/ideas')).services; } catch { ideas.services = []; }
}

async function fetchIdeas() {
  ideas.loading = true; ideas.error = ''; renderMonth();
  try {
    const r = await api('/api/ideas', { seeds: tasteSeeds(), exclude: ideaExcludes(), services: myServices, round: ideas.round });
    ideas.list = r.ideas;
    ideas.theaters = r.theaters || [];
    ideas.round += 1;
  } catch (e) { ideas.error = e.message; }
  ideas.loading = false;
  renderMonth();
}

function wireIdeas() {
  $('#getIdeas')?.addEventListener('click', () => { loadServices(); fetchIdeas(); });
  $('#svcBox')?.addEventListener('toggle', async (e) => {
    ideas.svcOpen = e.target.open;
    if (e.target.open && !ideas.services) { await loadServices(); renderMonth(); }
  });
  document.querySelectorAll('[data-svc]').forEach((b) => b.addEventListener('click', () => {
    const id = +b.dataset.svc;
    myServices = myServices.includes(id) ? myServices.filter((x) => x !== id) : [...myServices, id];
    store.set('mdm_services', JSON.stringify(myServices));
    ideas.round = 0;
    renderMonth();
  }));
  document.querySelectorAll('[data-tidea]').forEach((b) => b.addEventListener('click', () => {
    const m = ideas.theaters[+b.dataset.tidea];
    if (draft.length < 3 && !draft.some((d) => d.id === m.id)) draft.push({ id: m.id, title: m.title, year: m.year, poster: m.poster });
    renderMonth();
  }));
  document.querySelectorAll('[data-idea]').forEach((b) => b.addEventListener('click', () => {
    const m = ideas.list[+b.dataset.idea];
    if (draft.length < 3 && !draft.some((d) => d.id === m.id)) draft.push({ id: m.id, title: m.title, year: m.year, poster: m.poster });
    renderMonth();
  }));
}

// ---------- genre, summary, streaming (TMDB + JustWatch) ----------
const infos = {};   // tmdb id -> details | { error } | 'loading'

function infoBlock(m) {
  return m && m.id ? `<div class="info" data-info="${m.id}">${infoHtml(infos[m.id])}</div>` : '';
}

function provRow(label, list, link) {
  if (!list?.length) return '';
  return `<div class="providers"><span class="k">${label}</span>${list.map((p) => (p.logo
    ? `<a href="${esc(link)}" target="_blank" rel="noopener" title="${esc(p.name)}"><img src="https://image.tmdb.org/t/p/w92${esc(p.logo)}" alt="${esc(p.name)}"></a>`
    : `<span>${esc(p.name)}</span>`)).join('')}</div>`;
}

function infoHtml(d) {
  if (!d || d === 'loading') return '<div class="note">Loading details…</div>';
  if (d.error) return '';
  const rt = d.runtime ? `${Math.floor(d.runtime / 60)}h ${d.runtime % 60}m` : '';
  const meta = [d.genres.slice(0, 3).join(', '), rt].filter(Boolean).join(', ');
  const w = d.watch;
  const anywhere = w.stream.length || w.free.length || w.rent.length;
  return `${meta ? `<div class="genres">${esc(meta)}</div>` : ''}
    ${d.overview ? `<div class="overview" title="Tap to expand">${esc(d.overview)}</div>` : ''}
    ${provRow('Stream', w.stream, w.link)}${provRow('Free', w.free, w.link)}
    ${provRow('Rent', w.rent, w.link)}
    ${anywhere || d.theaters ? '' : `<div class="providers"><span class="none">Not streaming or for rent in the ${esc(d.region)} right now</span></div>`}
    ${d.theaters ? theaterHtml(d.theaters) : ''}`;
}

function theaterHtml(t) {
  return `<div class="theater"><b>In theaters now.</b>
    ${t.bam ? `<a href="${esc(t.bam.url)}" target="_blank" rel="noopener"><b>Playing at BAM</b> — showtimes & tickets</a>`
      : '<span class="note">Not on BAM\'s Now Playing list.</span>'}
    <div class="note"><a href="${esc(t.google)}" target="_blank" rel="noopener">All showtimes near ${esc(t.zip)}</a>, <a href="${esc(t.fandango)}" target="_blank" rel="noopener">Fandango</a></div>
  </div>`;
}

function paintInfo(id) {
  document.querySelectorAll(`[data-info="${id}"]`).forEach((el) => {
    el.innerHTML = infoHtml(infos[id]);
    el.querySelector('.overview')?.addEventListener('click', (e) => e.target.classList.toggle('full'));
  });
}

function hydrateInfo() {
  document.querySelectorAll('[data-info]').forEach((el) => {
    const id = el.dataset.info;
    if (infos[id] && infos[id] !== 'loading') { paintInfo(id); return; }
    if (infos[id] === 'loading') return;
    infos[id] = 'loading';
    api('/api/movie?id=' + id)
      .then((d) => { infos[id] = d; })
      .catch((e) => { infos[id] = { error: e.message }; })
      .finally(() => paintInfo(id));
  });
}

// ---------- Letterboxd ----------
const lbUser = (key) => state.letterboxd?.[key] || '';
const nameFor = (key) => state.meta.members.find((m) => slug(m) === key)
  || state.watchlists.find((w) => w.key === key)?.name || key;

function renderLetterboxd() {
  $('#lbWrap').classList.toggle('hidden', !me);
  const input = $('#lb');
  if (document.activeElement !== input) input.value = lbUser(myKey());
  const u = lbUser(myKey());
  if (!$('#lbMsg').dataset.flash) {
    $('#lbMsg').innerHTML = u ? `Linked to <a href="https://letterboxd.com/${esc(u)}/" target="_blank" rel="noopener">letterboxd.com/${esc(u)}</a>` : '';
  }
}

$('#lbSave').addEventListener('click', async () => {
  const msg = $('#lbMsg');
  try {
    const r = await api('/api/letterboxd', { name: me, username: $('#lb').value });
    msg.dataset.flash = '1';
    msg.textContent = r.username ? 'Saved. Your recent watches will show up below.' : 'Unlinked.';
    setTimeout(() => { delete msg.dataset.flash; renderLetterboxd(); }, 2500);
    $('#lb').blur();
    await load();
  } catch (e) { msg.textContent = e.message; }
});

async function loadDiaries() {
  const users = [...new Set(Object.values(state.letterboxd || {}))];
  const stale = users.filter((u) => !diaries[u] || Date.now() - diaries[u].at > 30 * 60 * 1000);
  if (!stale.length) return;
  await Promise.all(stale.map(async (u) => {
    try {
      const { entries } = await api('/api/letterboxd?user=' + encodeURIComponent(u));
      diaries[u] = { entries, at: Date.now() };
    } catch (e) {
      diaries[u] = { entries: [], error: e.message, at: Date.now() };
    }
  }));
  renderRecent();
  renderMonth();
}

// Who in the club has logged this movie on Letterboxd?
function seenBy(movie) {
  const names = [];
  for (const [key, user] of Object.entries(state.letterboxd || {})) {
    const d = diaries[user];
    if (!d) continue;
    const hit = d.entries.some((e) => (movie.id && e.tmdbId ? e.tmdbId === movie.id
      : e.title.toLowerCase() === String(movie.title).toLowerCase() && (!movie.year || e.year === movie.year)));
    if (hit) names.push(nameFor(key));
  }
  return names;
}

function seenTag(movie) {
  const names = seenBy(movie);
  return names.length ? `<div class="seen">Seen by ${names.map(esc).join(', ')}</div>` : '';
}

const stars = (r) => (r == null ? '' : '★'.repeat(Math.floor(r)) + (r % 1 ? '½' : ''));

function renderRecent() {
  const linked = Object.entries(state.letterboxd || {});
  $('#recentCard').classList.toggle('hidden', !linked.length);
  if (!linked.length) return;

  // remember which lists are open across refreshes
  const open = new Set([...document.querySelectorAll('#recent details[open]')].map((d) => d.dataset.k));

  $('#recent').innerHTML = linked
    .sort(([a], [b]) => nameFor(a).localeCompare(nameFor(b)))
    .map(([key, u]) => {
      const d = diaries[u];
      const entries = d?.entries || [];
      const body = !d ? '<div class="note">Loading…</div>'
        : d.error ? `<div class="note">Couldn't load right now. ${esc(d.error)}</div>`
        : entries.length ? entries.slice(0, 20).map((e) => `<div class="row">
            ${e.poster ? `<img class="poster" src="${esc(e.poster)}" alt="" loading="lazy">` : '<div class="poster"></div>'}
            <div class="grow"><div class="t"><a href="${esc(e.link)}" target="_blank" rel="noopener" style="color:inherit">${esc(e.title)}${e.year ? ` (${esc(e.year)})` : ''}</a></div>
            <small><span class="stars">${stars(e.rating)}</span>${e.liked ? ' ♥' : ''}${e.rewatch ? ', rewatch' : ''}</small></div>
            <small>${e.watched ? new Date(e.watched + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}</small></div>`).join('')
        : '<div class="note">Nothing logged recently.</div>';
      const latest = entries[0];
      return `<details class="lb" data-k="${esc(key)}" ${open.has(key) ? 'open' : ''}>
        <summary><span class="who">${esc(nameFor(key))}</span>
          <span class="note">${d && !d.error ? `${entries.length} recent${latest ? `, last: ${esc(latest.title)}` : ''}` : ''}</span></summary>
        <div class="lb-body">${body}
          <a class="note" href="https://letterboxd.com/${esc(u)}/" target="_blank" rel="noopener">Open ${esc(nameFor(key))}'s Letterboxd ↗</a></div>
      </details>`;
    }).join('');
}

// ---------- after the movie: ratings, questions, verdicts ----------
const Q = {
  pace: { label: 'Pace', opts: ['slow burn', 'just right', 'high energy', 'dragged'] },
  ending: { label: 'The ending', opts: ['nailed it', 'cheesy', 'left me thinking', 'lost me'] },
  feel: { label: 'It felt…', opts: ['fun', 'intense', 'heavy', 'weird', 'moving'], multi: true },
  rewatch: { label: 'Would you rewatch it?', opts: ['yes', 'maybe', 'no'] },
};
let reviewTarget = null;   // pick id being rated (null = the newest one waiting for you)
let reviewDraft = null;

const reviewsFor = (p) => state.reviews.filter((r) => r.pick === p.at);
// the movie this person watched for a pick (recommendation months: their own assignment)
const myAssignment = (p) => (p.mode === 'recommend' ? (p.assignments || []).find((a) => a.key === myKey()) : null);
const movieFor = (p) => (p.mode === 'recommend' ? myAssignment(p)?.movie || null : p);
const myReview = (p) => reviewsFor(p).find((r) => r.key === myKey());
const watchedHappened = (p) => !!p.date && p.date <= state.now;
function starText(v) {
  if (v == null) return '';
  const full = Math.floor(v + 0.25);
  const half = v - full >= 0.25 && v - full < 0.75;
  return '★'.repeat(full) + (half ? '½' : '');
}
function verdict(p) {
  const rs = reviewsFor(p);
  const w = rs.filter((r) => r.watched && r.stars);
  const avg = w.length ? w.reduce((t, r) => t + r.stars, 0) / w.length : 0;
  const sd = w.length > 1 ? Math.sqrt(w.reduce((t, r) => t + (r.stars - avg) ** 2, 0) / w.length) : 0;
  const tally = {};
  for (const q of Object.keys(Q)) {
    tally[q] = {};
    for (const r of w) for (const a of [].concat(r[q] || [])) if (a) tally[q][a] = (tally[q][a] || 0) + 1;
  }
  return { rs, w, n: w.length, avg, sd, tally, skipped: rs.filter((r) => !r.watched) };
}

function lbLink(p) {
  return p.id ? `<a class="btn ghost small" href="https://letterboxd.com/tmdb/${p.id}/" target="_blank" rel="noopener">Log it on Letterboxd ↗</a>` : '';
}

function verdictHtml(p) {
  const v = verdict(p);
  if (!v.rs.length) return '<p class="note">No answers yet.</p>';
  const top = (q) => Object.entries(v.tally[q]).sort((a, b) => b[1] - a[1]);
  const rows = Object.keys(Q).map((q) => {
    const t = top(q);
    return t.length ? `<div class="v-row"><span class="k">${esc(Q[q].label)}</span>${t.map(([a, n]) => `<span class="chip on small-chip">${esc(a)}${n > 1 ? ` ×${n}` : ''}</span>`).join('')}</div>` : '';
  }).join('');
  const takes = v.w.filter((r) => r.take).map((r) => `<div class="why">“${esc(r.take)}” <b>— ${esc(r.name)}</b></div>`).join('');
  const each = v.w.map((r) => `<span class="note">${esc(r.name)} <span class="stars">${starText(r.stars)}</span></span>`).join(', ');
  return `${v.n ? `<div class="verdict-score"><span class="stars big">${starText(v.avg)}</span> <b>${v.avg.toFixed(1)}</b> <span class="note">from ${v.n} ${v.n === 1 ? 'person' : 'people'}${v.n > 1 && v.sd >= 1.25 ? ', divisive!' : ''}</span></div>
    <div style="margin:4px 0 8px">${each}</div>` : ''}
    ${rows}${takes}
    ${v.skipped.length ? `<p class="note">Didn't watch: ${v.skipped.map((r) => esc(r.name)).join(', ')}</p>` : ''}`;
}

function recVerdictHtml(p, revealed) {
  return (p.assignments || []).map((a) => {
    const rv = reviewsFor(p).find((x) => x.key === a.key);
    const seen = revealed || a.key === myKey();
    return `<div class="rec-verdict"><div class="t">${esc(a.name)} watched ${esc(label(a.movie))}</div>
      <small class="note">recommended by ${esc(a.fromName)}</small>
      ${!rv ? '<small class="note">No answer yet.</small>'
        : !rv.watched ? '<small class="note">Didn\'t get to it.</small>'
        : seen ? `<div><span class="stars">${starText(rv.stars)}</span> ${rv.stars.toFixed(1)}${rv.feel?.length ? `, ${rv.feel.map(esc).join(', ')}` : ''}${rv.ending ? `, ending: ${esc(rv.ending)}` : ''}</div>${rv.take ? `<div class="why">“${esc(rv.take)}”</div>` : ''}` : ''}
    </div>`;
  }).join('');
}

function reviewFormHtml(p) {
  const d = reviewDraft;
  const chip = (q, o) => {
    const on = Q[q].multi ? d[q].includes(o) : d[q] === o;
    return `<button class="chip ${on ? 'on' : ''}" data-q="${q}" data-o="${esc(o)}">${esc(o)}</button>`;
  };
  const starsInput = [1, 2, 3, 4, 5].map((n) => {
    const fill = d.stars >= n ? 100 : d.stars >= n - 0.5 ? 50 : 0;
    return `<span class="star" data-star="${n}"><span class="star-bg">★</span><span class="star-fg" style="width:${fill}%">★</span></span>`;
  }).join('');
  return `<div class="stars-input">${starsInput}<span class="note" id="starVal">${d.stars ? d.stars.toFixed(1) : 'Tap to rate'}</span></div>
    <p class="note" style="margin:2px 0 10px">Tap the left side of a star for a half.</p>
    ${Object.keys(Q).map((q) => `<div class="q"><div class="k">${esc(Q[q].label)}${Q[q].multi ? ' <span class="note">(pick any)</span>' : ''}</div><div class="chips">${Q[q].opts.map((o) => chip(q, o)).join('')}</div></div>`).join('')}
    <label for="take">Hot take <span class="note">(optional)</span></label>
    <input id="take" maxlength="200" placeholder="One line. Make it count." value="${esc(d.take)}">
    <div><button id="sendReview" ${d.stars ? '' : 'disabled'}>Submit</button>
    <button class="ghost" id="didntWatch">I didn't watch it</button></div>
    <div id="reviewErr" class="err"></div>`;
}

function currentWatchedPick() {
  const eligible = state.picks.filter(watchedHappened);
  if (!eligible.length) return null;
  let p = reviewTarget ? state.picks.find((x) => x.at === reviewTarget) : null;
  if (!p) p = eligible.find((x) => !myReview(x) && Date.now() - x.at < 120 * 86400000) || eligible[0];
  return p;
}

function renderReview() {
  const el = $('#reviewCard');
  const p = currentWatchedPick();
  if (!p || !me) { el.classList.add('hidden'); return; }
  const mine = myReview(p);
  const answered = reviewsFor(p).length;
  const mv = movieFor(p);
  el.classList.remove('hidden');
  const a = myAssignment(p);
  let h = `<h2>${mine || (p.mode === 'recommend' && !a) ? 'The verdict' : 'How was it?'}</h2>`;
  if (p.mode === 'recommend') {
    h += a ? `<div class="rev-head">${posterImg(a.movie)}
        <div class="grow"><div class="t" style="font-size:20px">${esc(label(a.movie))}</div>
        <small class="note">recommended to you by ${esc(a.fromName)}, recommendation month</small>
        <div>${lbLink(a.movie)}</div></div></div>` : `<p class="note">Recommendation month${p.date ? ', ' + esc(fmtDate(p.date, { hour: undefined, minute: undefined })) : ''}. You sat this one out.</p>`;
  } else {
    h += `<div class="rev-head">${posterImg(p)}
      <div class="grow"><div class="t" style="font-size:20px">${esc(label(p))}</div>
      <small class="note">${p.mode === 'random' ? `drawn from ${esc(p.by)}'s watchlist` : `${esc(p.by)}'s pick`}${p.date ? ', ' + esc(fmtDate(p.date, { hour: undefined, minute: undefined })) : ''}</small>
      <div>${lbLink(p)}</div></div></div>`;
  }
  if (p.mode === 'recommend' && !a) {
    h += recVerdictHtml(p, true);
  } else if (mine && !reviewDraft) {
    h += p.mode === 'recommend' ? recVerdictHtml(p, true) : verdictHtml(p);
    h += `<button class="ghost small" id="editReview">${mine.watched ? 'Change my answers' : 'Actually, I watched it'}</button>`;
  } else {
    if (!reviewDraft) reviewDraft = { stars: mine?.stars || 0, pace: mine?.pace || '', ending: mine?.ending || '', feel: [...(mine?.feel || [])], rewatch: mine?.rewatch || '', take: mine?.take || '' };
    h += `<p class="note">${answered ? `${answered} ${answered === 1 ? 'person has' : 'people have'} answered. Yours unlocks what everyone said.` : 'Be the first to answer.'}</p>`;
    h += reviewFormHtml(p);
  }
  el.innerHTML = h;
  wireReview(p);
}

function wireReview(p) {
  $('#editReview')?.addEventListener('click', () => {
    const m = myReview(p);
    reviewDraft = { stars: m?.stars || 0, pace: m?.pace || '', ending: m?.ending || '', feel: [...(m?.feel || [])], rewatch: m?.rewatch || '', take: m?.take || '' };
    renderReview();
  });
  document.querySelectorAll('#reviewCard [data-star]').forEach((st) => st.addEventListener('click', (e) => {
    const n = +st.dataset.star;
    const rect = st.getBoundingClientRect();
    reviewDraft.stars = e.clientX - rect.left < rect.width / 2 ? n - 0.5 : n;
    reviewDraft.take = $('#take')?.value || reviewDraft.take;
    renderReview();
  }));
  document.querySelectorAll('#reviewCard [data-q]').forEach((b) => b.addEventListener('click', () => {
    const q = b.dataset.q, o = b.dataset.o;
    if (Q[q].multi) reviewDraft[q] = reviewDraft[q].includes(o) ? reviewDraft[q].filter((x) => x !== o) : [...reviewDraft[q], o];
    else reviewDraft[q] = reviewDraft[q] === o ? '' : o;
    reviewDraft.take = $('#take')?.value || reviewDraft.take;
    renderReview();
  }));
  $('#take')?.addEventListener('input', (e) => { reviewDraft.take = e.target.value; });
  const sendIt = async (payload) => {
    if (p.mode === 'recommend' && !myAssignment(p)) return;
    try {
      await api('/api/review', { name: me, at: p.at, ...payload });
      reviewDraft = null;
      reviewTarget = p.at;
      await load();
    } catch (e) { $('#reviewErr').textContent = e.message; }
  };
  $('#sendReview')?.addEventListener('click', () => sendIt({ watched: true, ...reviewDraft }));
  $('#didntWatch')?.addEventListener('click', () => sendIt({ watched: false }));
}

// ---------- scoreboard + year wrap-up ----------
function renderStats() {
  const scored = state.picks.map((p) => ({ p, v: verdict(p) })).filter((x) => x.v.n);
  const board0 = scored.filter((x) => x.p.mode !== 'recommend');
  const anyQuiz = Object.values(state.quizzes || {}).some((q) => (q.board || []).some((b) => b.done));
  $('#statsCard').classList.toggle('hidden', !scored.length && !anyQuiz);
  if (!scored.length && !anyQuiz) return;
  const year = state.now.slice(0, 4) || String(new Date().getFullYear());

  // picker scoreboard
  const by = {};
  for (const { p, v } of scored) if (p.mode !== 'recommend') (by[p.by] ||= []).push({ p, avg: v.avg });
  const board = !board0.length ? [] : Object.entries(by).map(([name, list]) => ({
    name, n: list.length, avg: list.reduce((t, x) => t + x.avg, 0) / list.length,
    best: list.sort((a, b) => b.avg - a.avg)[0],
  })).sort((a, b) => b.avg - a.avg);
  let h = !board.length ? '' : `<h3 class="sub" style="margin-top:0">Whose picks land best</h3>` + board.map((b, i) => `<div class="row">
      <div class="rank">${i + 1}</div>
      <div class="grow"><div class="t">${esc(b.name)}</div><small>${b.n} pick${b.n === 1 ? '' : 's'}, best: ${esc(b.best.p.title)}</small></div>
      <div><span class="stars">${starText(b.avg)}</span> <b>${b.avg.toFixed(1)}</b></div></div>`).join('');

  // year wrap-up
  // best recommenders: how the people they recommended to rated those movies
  const recBy = {};
  for (const p of state.picks.filter((x) => x.mode === 'recommend')) for (const a of p.assignments || []) {
    const rv = reviewsFor(p).find((x) => x.key === a.key && x.watched && x.stars);
    if (rv) (recBy[a.fromKey] ||= { name: a.fromName, stars: [], best: null }).stars.push(rv.stars);
    if (rv && (!recBy[a.fromKey].best || rv.stars > recBy[a.fromKey].best.stars)) recBy[a.fromKey].best = { title: a.movie.title, stars: rv.stars };
  }
  const recBoard = Object.values(recBy).map((x) => ({ ...x, avg: x.stars.reduce((t, v) => t + v, 0) / x.stars.length })).sort((a, b) => b.avg - a.avg);
  if (recBoard.length) {
    h += `<h3 class="sub">Best recommenders</h3>` + recBoard.map((b, i) => `<div class="row"><div class="rank">${i + 1}</div>
      <div class="grow"><div class="t">${esc(b.name)}</div><small>${b.stars.length} rec${b.stars.length === 1 ? '' : 's'} watched, best landed: ${esc(b.best.title)}</small></div>
      <div><span class="stars">${starText(b.avg)}</span> <b>${b.avg.toFixed(1)}</b></div></div>`).join('');
  }
  const yr = scored.filter(({ p }) => p.mode !== 'recommend' && String(p.date || new Date(p.at).toISOString()).startsWith(year));
  if (yr.length && board0.length) {
    const top = [...yr].sort((a, b) => b.v.avg - a.v.avg)[0];
    const divisive = yr.filter((x) => x.v.n >= 2).sort((a, b) => b.v.sd - a.v.sd)[0];
    const people = {};
    const yearPicks = state.picks.filter((p) => String(p.date || new Date(p.at).toISOString()).startsWith(year) && watchedHappened(p));
    for (const p of yearPicks) for (const r of reviewsFor(p)) {
      const x = (people[r.key] ||= { name: r.name, watched: 0, stars: [] });
      if (r.watched) { x.watched += 1; if (r.stars) x.stars.push(r.stars); }
    }
    const feel = {};
    for (const { v } of yr) for (const [a, n] of Object.entries(v.tally.feel)) feel[a] = (feel[a] || 0) + n;
    const topFeel = Object.entries(feel).sort((a, b) => b[1] - a[1])[0];
    h += `<h3 class="sub">${esc(year)} wrap-up</h3>
      <div class="wrap-grid">
        <div class="stat"><div class="k">Top rated</div><div class="t">${esc(top.p.title)}</div><small class="note">${top.v.avg.toFixed(1)}★, ${esc(top.p.by)}'s pick</small></div>
        ${divisive && divisive.v.sd > 0 ? `<div class="stat"><div class="k">Most divisive</div><div class="t">${esc(divisive.p.title)}</div><small class="note">ratings from ${Math.min(...divisive.v.w.map((r) => r.stars))}★ to ${Math.max(...divisive.v.w.map((r) => r.stars))}★</small></div>` : ''}
        <div class="stat"><div class="k">Movies watched</div><div class="t num">${yearPicks.length}</div><small class="note">${yr.length} rated</small></div>
        ${topFeel ? `<div class="stat"><div class="k">The club's vibe</div><div class="t num">${esc(topFeel[0])}</div><small class="note">most-picked feeling</small></div>` : ''}
      </div>
      <div style="margin-top:10px">${Object.values(people).sort((a, b) => b.watched - a.watched).map((x) => `<div class="row person"><div class="grow t">${esc(x.name)}</div>
        <small>watched ${x.watched} of ${yearPicks.length}${x.stars.length ? `, gives ${(x.stars.reduce((t, s) => t + s, 0) / x.stars.length).toFixed(1)}★ on average` : ''}</small></div>`).join('')}</div>`;
  }
  const divers = {};
  for (const q of Object.values(state.quizzes || {})) for (const b of q.board || []) {
    if (!b.done) continue;
    const d = (divers[b.key] ||= { name: b.name, depth: 0, quizzes: 0, wins: 0 });
    d.depth += b.depth; d.quizzes += 1;
    if (q.board[0]?.key === b.key && q.board.filter((x) => x.done).length > 1) d.wins += 1;
  }
  const dl = Object.values(divers).sort((a, b) => b.depth - a.depth);
  if (dl.length) {
    h += `<h3 class="sub">All-time box office (quiz totals)</h3>` + dl.map((d, i) => `<div class="row"><div class="rank">${i + 1}</div>
      <div class="grow"><div class="t">${esc(d.name)}</div><small>${d.quizzes} quiz${d.quizzes === 1 ? '' : 'zes'}${d.wins ? `, ${d.wins} win${d.wins === 1 ? '' : 's'}` : ''}</small></div>
      <div><b>${money(d.depth)}</b></div></div>`).join('');
  }
  $('#statsHead').textContent = 'Scoreboard';
  $('#stats').innerHTML = h;
}

// ---------- go see together (BAM + elsewhere) ----------
let theaters = null;
let showAllBam = false;
const openFilms = new Set();

async function loadTheaters() {
  try { theaters = await api('/api/theaters'); }
  catch (e) { theaters = { error: e.message, bam: [], elsewhere: [] }; }
  renderOut();
}

const fmtShow = (d) => new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const goingFor = (id) => state.outings.find((o) => o.id === id)?.people || [];

function inviteText(o) {
  return `🎟️ Movie club field trip? ${o.film} at BAM, ${fmtShow(o.start)}${o.venue ? ` (${o.venue})` : ''}. In so far: ${o.people.map((p) => p.name).join(', ')}.${o.ticket ? `\nTickets: ${o.ticket}` : ''}\nmajordudemedia.com`;
}

function renderPlans() {
  const plans = state.outings.filter((o) => o.people.length);
  $('#plans').innerHTML = plans.length ? `<h3 class="sub" style="margin-top:0">Plans</h3>` + plans.map((o) => `<div class="plan">
      <div class="grow"><div class="t">${esc(o.film)}</div>
        <small>${esc(fmtShow(o.start))}${o.venue ? ', ' + esc(o.venue) : ''}</small>
        <small><b>In:</b> ${o.people.map((p) => esc(p.name)).join(', ')}</small></div>
      <div class="plan-btns">${o.ticket ? `<a class="btn small" href="${esc(o.ticket)}" target="_blank" rel="noopener">Tickets</a>` : ''}
        <button class="small ghost" data-invite="${esc(o.id)}">Copy invite</button></div></div>`).join('') : '';
  $('#plans').querySelectorAll('[data-invite]').forEach((b) => b.addEventListener('click', async () => {
    const o = state.outings.find((x) => x.id === b.dataset.invite);
    const msg = inviteText(o);
    try { await navigator.clipboard.writeText(msg); b.textContent = 'Copied!'; } catch { prompt('Copy this:', msg); }
  }));
  if (theaters) renderOut();
}

function screeningChips(f) {
  const shows = f.screenings;
  if (!shows.length) return `<p class="note">${esc(f.status)}. Showtimes aren't posted yet. <a href="${esc(f.bamUrl)}" target="_blank" rel="noopener">BAM page ↗</a></p>`;
  const open = openFilms.has(f.bamUrl);
  // evenings and weekends first unless expanded
  const nice = shows.filter((s) => { const d = new Date(s.start); return d.getHours() >= 17 || [0, 6].includes(d.getDay()); });
  const list = open ? shows : (nice.length ? nice : shows).slice(0, 6);
  return `<div class="shows">${list.map((s) => {
    const ppl = goingFor(s.id);
    const mine = ppl.some((p) => p.key === myKey());
    return `<div class="show ${ppl.length ? 'has' : ''}">
      <div class="grow"><b>${esc(fmtShow(s.start))}</b> <small class="note">${esc(s.venue)}${s.soldOut ? ', sold out' : ''}</small>
        ${ppl.length ? `<small>In: ${ppl.map((p) => esc(p.name)).join(', ')}</small>` : ''}</div>
      <button class="small ${mine ? '' : 'ghost'}" data-going="${esc(f.bamUrl)}|${esc(s.id)}" ${!me || s.soldOut ? 'disabled' : ''}>${mine ? '✓ I\'m in' : 'I\'m in'}</button>
      <a class="small-link" href="${esc(s.ticket)}" target="_blank" rel="noopener">Tickets</a>
    </div>`;
  }).join('')}</div>
  ${shows.length > list.length ? `<button class="small ghost" data-more="${esc(f.bamUrl)}">All ${shows.length} screenings</button>` : ''}
  ${open && nice.length ? `<button class="small ghost" data-less="${esc(f.bamUrl)}">Fewer</button>` : ''}`;
}

function renderOut() {
  const el = $('#out');
  if (!theaters) return;
  if (theaters.error && !theaters.bam.length) { el.innerHTML = `<div class="err">${esc(theaters.error)}</div>`; return; }
  const bam = theaters.bam;
  const shown = showAllBam ? bam : bam.slice(0, 4);
  let h = `<p class="note" style="margin-top:0">At BAM now and coming soon, ${theaters.tasteUsed ? 'ranked by what the club has liked' : 'best-reviewed first'}${theaters.wantFaster ? ', leaning livelier since recent picks felt slow' : ''}. Tap "I'm in" on a showtime and everyone sees who's going.${me ? '' : ' Pick your name at the top first.'}</p>`;
  h += shown.map((f) => {
    const t = f.tmdb;
    const poster = t?.poster ? `<img class="poster" src="https://image.tmdb.org/t/p/w185${esc(t.poster)}" alt="" loading="lazy">`
      : f.image ? `<img class="poster" src="${esc(f.image)}" alt="" loading="lazy" style="object-fit:cover">` : '<div class="poster"></div>';
    return `<div class="bam-film">
      <div class="bam-top">${poster}
        <div class="grow"><div class="t">${esc(f.title)}</div>
          <small class="note">${f.nowPlaying ? '<b>Now playing</b>' : esc(f.status)}${f.runtime ? `, ${f.runtime} min` : ''}${f.price ? `, $${f.price}` : ''}${t?.votes > 30 ? `, ★ ${t.rating.toFixed(1)} TMDB` : ''}</small>
          ${f.blurb ? `<div class="blurb">${esc(f.blurb)}</div>` : ''}
          <div class="links"><a href="${esc(f.bamUrl)}" target="_blank" rel="noopener">BAM page ↗</a>${t ? `, <a href="https://www.themoviedb.org/movie/${t.id}" target="_blank" rel="noopener">TMDB</a>, <a href="https://letterboxd.com/tmdb/${t.id}/" target="_blank" rel="noopener">Letterboxd</a>` : ''}</div>
        </div></div>
      ${screeningChips(f)}
    </div>`;
  }).join('') || '<p class="note">Couldn\'t load BAM\'s schedule right now.</p>';
  if (bam.length > 4) h += `<button class="ghost small" id="bamAll">${showAllBam ? 'Show fewer' : `Show all ${bam.length} at BAM`}</button>`;
  if (theaters.elsewhere?.length) {
    h += `<details class="lb" style="margin-top:12px"><summary><span class="who">Elsewhere in theaters</span><span class="note">${theaters.elsewhere.length} picks</span></summary><div class="lb-body">`
      + theaters.elsewhere.map((m) => `<div class="row">${posterImg(m)}<div class="grow"><div class="t">${esc(label(m))}</div>
        <small>${m.rating ? `★ ${m.rating.toFixed(1)} TMDB, ` : ''}<a href="${esc(m.links.google)}" target="_blank" rel="noopener">Showtimes near ${esc(m.links.zip)}</a></small></div></div>`).join('')
      + '</div></details>';
  }
  el.innerHTML = h;

  el.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', () => { openFilms.add(b.dataset.more); renderOut(); }));
  el.querySelectorAll('[data-less]').forEach((b) => b.addEventListener('click', () => { openFilms.delete(b.dataset.less); renderOut(); }));
  $('#bamAll')?.addEventListener('click', () => { showAllBam = !showAllBam; renderOut(); });
  el.querySelectorAll('[data-going]').forEach((b) => b.addEventListener('click', async () => {
    const [filmUrl, id] = b.dataset.going.split('|');
    const f = theaters.bam.find((x) => x.bamUrl === filmUrl);
    const s = f?.screenings.find((x) => x.id === id);
    if (!s) return;
    const going = !goingFor(id).some((p) => p.key === myKey());
    b.disabled = true;
    try {
      await api('/api/theaters', { name: me, going, screening: { id: s.id, film: f.title, filmUrl, start: s.start, ticket: s.ticket, venue: s.venue } });
      await load();
    } catch (e) { alert(e.message); b.disabled = false; }
  }));
}

// ---------- the movie quiz: "Opening Weekend" ----------
// Points are box office: every 10 points is $1M.
const quizInfo = {};        // quiz key -> status from /api/quiz
let quizPoll = null;
let game = null;            // the quiz being played right now
const money = (pts) => {
  const m = Math.max(0, Number(pts || 0)) / 10;
  if (!m) return '$0';
  return m >= 1000 ? `$${(m / 1000).toFixed(2)}B` : `$${m.toFixed(m >= 100 ? 0 : 1)}M`;
};
const fmtM = money;
function verdictFor(pts, max) {
  const f = max ? pts / max : 0;
  if (f >= 1) return { name: 'Best Picture contender', line: 'Doubled down and cleaned up.' };
  if (f >= 0.8) return { name: 'Blockbuster', line: 'Lines around the block.' };
  if (f >= 0.6) return { name: 'Sleeper hit', line: 'Word of mouth did the work.' };
  if (f >= 0.4) return { name: 'Cult classic', line: 'Small audience, big feelings.' };
  if (f >= 0.2) return { name: 'Limited release', line: 'Two theaters and a dream.' };
  return { name: 'Straight to streaming', line: 'Rewatch it and try again next month.' };
}

const quizArgs = (p) => (p.mode === 'recommend' ? { at: p.at, movieId: myAssignment(p)?.movie.id } : { at: p.at });
const quizKey = (p) => (p.mode === 'recommend' ? `${p.at}:${myAssignment(p)?.movie.id}` : String(p.at));
async function fetchQuizStatus(p, force) {
  const k = quizKey(p);
  if (!force && quizInfo[k] && quizInfo[k].status !== 'generating') return quizInfo[k];
  quizInfo[k] = quizInfo[k] || { status: 'loading' };
  try {
    quizInfo[k] = await api('/api/quiz', { action: 'status', name: me, ...quizArgs(p) });
  } catch (e) {
    quizInfo[k] = { status: 'error', message: e.message };
  }
  return quizInfo[k];
}

function boardHtml(board, mineKey) {
  const done = board.filter((b) => b.done);
  if (!done.length) return '<p class="note">No one has finished yet.</p>';
  return `<ol class="chart">${done.map((b, i) => `<li class="${b.key === mineKey ? 'me' : ''}">
      <span class="chart-pos">${i + 1}</span>
      <span class="chart-name">${esc(b.name)}<small>${b.correct}/${b.total} right${b.deepText ? `, deep cut “${esc(b.deepText)}”${b.deepMatch ? (b.deepRare ? ', nobody else said it' : '') : ', no dice'}` : ''}${b.wager ? `, bet ${money(b.wager)}` : ''}</small></span>
      <span class="chart-gross">${money(b.depth)}</span></li>`).join('')}</ol>`;
}

const gridOf = (review) => (review?.questions || []).map((q) => (q.correct ? '🟨' : q.mineText === 'ran out of time' ? '⬛' : '🟥')).join('');
function shareText(p, info) {
  const mine = info.board.find((b) => b.key === myKey());
  const rank = info.board.filter((b) => b.done).findIndex((b) => b.key === myKey()) + 1;
  const v = verdictFor(mine?.depth || 0, mine?.max || 1);
  return `${p.title}, the quiz\n${gridOf(info.review)}\n${money(mine?.depth)}, ${v.name}${rank ? `, #${rank} in the club` : ''}\nmajordudemedia.com`;
}

async function renderQuizCard() {
  const el = $('#quizCard');
  const p0 = currentWatchedPick();
  const mv = p0 ? movieFor(p0) : null;
  if (!p0 || !me || !mv?.id) { el.classList.add('hidden'); return; }
  const p = p0.mode === 'recommend' ? { ...p0, title: mv.title } : p0;
  el.classList.remove('hidden');
  const info = quizInfo[quizKey(p)];
  if (!info) {
    el.innerHTML = `<h2>The quiz</h2><p class="note">Loading…</p>`;
    setTimeout(() => {
      if (!quizInfo[quizKey(p)] || quizInfo[quizKey(p)].status === 'loading') {
        const n = el.querySelector('.note');
        if (n) n.innerHTML = `Writing the <i class="ttl">${esc(p.title)}</i> quiz from the movie's plot. The first time takes up to a minute.`;
      }
    }, 2500);
    await fetchQuizStatus(p);
    return renderQuizCard();
  }
  let h = `<h2>The quiz</h2>`;
  if (info.status === 'loading') h += '<p class="note">Loading…</p>';
  else if (info.status === 'generating') {
    h += `<p>Writing the <i class="ttl">${esc(p.title)}</i> quiz. This takes about 20 seconds.</p>`;
    clearTimeout(quizPoll);
    quizPoll = setTimeout(async () => { await fetchQuizStatus(p, true); renderQuizCard(); }, 5000);
  } else if (info.status === 'needsPlot' || info.status === 'skipped') {
    h += `<p class="note">${esc(info.message || 'No plot summary yet.')}</p>`;
  } else if (info.status === 'error') {
    h += `<p class="note">The quiz couldn't be written: ${esc(info.message || 'unknown error')}</p>
      <button class="small ghost" id="quizRetry">Try again</button>`;
  } else if (info.status === 'live') {
    if (!info.done) {
      const others = info.board.filter((b) => b.done);
      h += `<div class="quiz-intro">
        <p class="lede">How closely were you watching <i class="ttl">${esc(p.title)}</i>?</p>
        <p>Your answers are your box office. Right ones sell tickets, fast ones sell more, and a streak sells more still.${info.hasDeep ? ' At the end you can bet some of your take on one last hard question.' : ''} It takes about five minutes.</p>
        <button id="quizGo" class="big">${info.started ? 'Keep going (the clock kept running)' : 'Start the quiz'}</button>
        ${others.length ? `<p class="note">${others.map((b) => esc(b.name)).join(', ')} already played. You'll see their numbers when you finish.</p>` : ''}
      </div>`;
    } else {
      const mine = info.board.find((b) => b.key === myKey());
      const done = info.board.filter((b) => b.done);
      const rank = done.findIndex((b) => b.key === myKey()) + 1;
      const v = verdictFor(mine?.depth || 0, mine?.max || 1);
      h += `<div class="quiz-result">
        <div class="gross">${money(mine?.depth)}</div>
        <div class="verdict-name">${esc(v.name)}</div>
        <p class="note">${esc(v.line)} ${mine?.correct}/${mine?.total} right, number ${rank} of ${done.length} in the club.</p>
        <div class="grid-emoji" aria-label="Your answers">${gridOf(info.review)}</div>
        <button class="small" id="quizShare">Copy my score</button>
      </div>
      <h3 class="sub">Box office chart</h3>${boardHtml(info.board, myKey())}
      <details class="fold"><summary>Answers</summary><div class="fold-body">
        ${(info.review?.questions || []).map((q, i) => `<div class="rev-q ${q.correct ? 'ok' : 'bad'}">
          <div class="rev-round">${esc(q.round)}</div>
          <div class="t">${esc(q.q)}</div>
          <small>Answer: <b>${esc(q.answerText)}</b>${!q.correct && q.mineText ? `. You: ${esc(q.mineText)}` : ''}</small>
          ${q.explain ? `<small class="note">${esc(q.explain)}</small>` : ''}</div>`).join('')}
        ${info.review?.deepCut ? `<div class="rev-q"><div class="rev-round">Deep cut</div><div class="t">${esc(info.review.deepCut.q)}</div>
          <small>You said <b>${esc(info.review.deepCut.mine?.text || 'nothing')}</b>${info.review.deepCut.mine?.match ? ', which counts' : ", which doesn't count"}${info.review.deepCut.mine?.wager ? ` (bet ${money(info.review.deepCut.mine.wager)})` : ''}.</small>
          <small class="note">Accepted: ${info.review.deepCut.answers.map(esc).join(', ')}</small></div>` : ''}
      </div></details>
      <p class="note credits">${info.source?.kind === 'wikipedia' && info.source.url ? `Plot facts from <a href="${esc(info.source.url)}" target="_blank" rel="noopener">Wikipedia</a>. ` : ''}Questions are written by AI and can be wrong.</p>`;
    }
  }
  el.innerHTML = h;
  $('#quizRetry')?.addEventListener('click', async () => { delete quizInfo[quizKey(p)]; renderQuizCard(); });
  $('#quizGo')?.addEventListener('click', () => startGame(p));
  $('#quizShare')?.addEventListener('click', async (e) => {
    const t = shareText(p, info);
    try { await navigator.clipboard.writeText(t); e.target.textContent = 'Copied'; } catch { prompt('Copy this:', t); }
  });
}

// ----- the game screen -----
function stage(html) {
  const st = $('#quizStage');
  st.innerHTML = `<div class="qs-inner">${html}</div>`;
  st.classList.remove('hidden');
  document.body.classList.add('no-scroll');
}
function closeStage() {
  $('#quizStage').classList.add('hidden');
  document.body.classList.remove('no-scroll');
  clearInterval(game?.tick);
}
const stageTop = (left) => `<div class="qs-top"><span>${left}</span><span class="qs-score">${money(game.score)}</span></div>`;

async function startGame(p) {
  game = { p, score: 0 };
  stage(`<div class="qs-marquee">Opening weekend</div><p class="qs-title"><i>${esc(p.title)}</i></p><p>Getting your first question…</p>`);
  nextQuestion();
}

async function nextQuestion() {
  try {
    const q = await api('/api/quiz', { action: 'next', name: me, ...quizArgs(game.p) });
    if (q.type === 'done') return finishGame();
    game.q = q;
    if (q.score != null) game.score = q.score;
    game.deadline = Date.now() + (q.remainingMs || 0);
    game.answered = false;
    game.order = [];
    drawQuestion();
  } catch (e) {
    stage(`<p>${esc(e.message)}</p><button id="qsClose">Close</button>`);
    $('#qsClose').onclick = closeStage;
  }
}

function drawQuestion() {
  const q = game.q;
  clearInterval(game.tick);
  if (q.type === 'wager') return drawWager();
  const isDeep = q.type === 'deep';
  const label = isDeep ? 'Deep cut' : `${esc(q.round)}, ${q.num} of ${q.total}`;
  let body = '';
  if (isDeep) {
    body = `<p class="qs-hint">${q.wager ? `${money(q.wager)} riding on this. ` : ''}Type anything that fits. An answer nobody else in the club gives earns the most.</p>
      <form id="deepForm" class="deep-form"><input id="deepIn" autocomplete="off" maxlength="80" placeholder="Your answer"><button>Submit</button></form>`;
  } else if (q.type === 'tf') {
    body = `<div class="qs-tf">${q.options.map((o, i) => `<button class="qs-opt" data-c="${i}">${esc(o)}</button>`).join('')}</div>`;
  } else if (q.type === 'order') {
    body = `<p class="qs-hint">Tap them in the order they happen.</p>
      <div class="qs-order">${q.events.map((e, i) => `<button class="qs-ev" data-e="${i}"><span class="ev-n"></span><span>${esc(e)}</span></button>`).join('')}</div>
      <div class="qs-row"><button class="ghost small" id="ordReset">Start over</button><button id="ordGo" disabled>Lock it in</button></div>`;
  } else if (q.type === 'cast') {
    body = `<div class="qs-cast">${q.options.map((o, i) => `<button class="qs-opt cast-opt" data-c="${i}">
      ${q.images?.[i] ? `<img src="https://image.tmdb.org/t/p/w185${esc(q.images[i])}" alt="">` : '<span class="cast-blank"></span>'}<span>${esc(o)}</span></button>`).join('')}</div>`;
  } else {
    body = `<div class="qs-opts">${q.options.map((o, i) => `<button class="qs-opt" data-c="${i}">${esc(o)}</button>`).join('')}</div>`;
  }
  stage(`${stageTop(label)}
    <div class="qs-timer"><i id="qsBar"></i></div>
    <div class="qs-q">${esc(q.q)}</div>
    ${body}
    ${q.streak >= 2 && !isDeep ? `<div class="qs-streak">${q.streak} in a row. Keep it going for a bonus.</div>` : ''}
    <div id="qsFeedback" class="qs-feedback" aria-live="polite"></div>`);
  if (isDeep) {
    $('#deepIn').focus();
    $('#deepForm').addEventListener('submit', (e) => { e.preventDefault(); sendDeep($('#deepIn').value); });
  } else if (q.type === 'order') {
    const paint = () => {
      document.querySelectorAll('.qs-ev').forEach((b) => {
        const pos = game.order.indexOf(+b.dataset.e);
        b.classList.toggle('picked', pos >= 0);
        b.querySelector('.ev-n').textContent = pos >= 0 ? pos + 1 : '';
      });
      $('#ordGo').disabled = game.order.length !== 4;
    };
    document.querySelectorAll('.qs-ev').forEach((b) => b.addEventListener('click', () => {
      const e = +b.dataset.e;
      if (game.answered || game.order.includes(e)) return;
      game.order.push(e);
      paint();
    }));
    $('#ordReset').addEventListener('click', () => { game.order = []; paint(); });
    $('#ordGo').addEventListener('click', () => sendAnswer(game.order.slice()));
  } else {
    document.querySelectorAll('.qs-opt').forEach((b) => b.addEventListener('click', () => sendAnswer(+b.dataset.c)));
  }
  const limit = q.limitMs;
  game.tick = setInterval(() => {
    const left = Math.max(0, game.deadline - Date.now());
    const bar = $('#qsBar');
    if (bar) { bar.style.width = `${(left / limit) * 100}%`; bar.classList.toggle('low', left < 5000); }
    if (left <= 0 && !game.answered) {
      clearInterval(game.tick);
      if (isDeep) sendDeep($('#deepIn')?.value || '');
      else sendAnswer(q.type === 'order' ? game.order.slice() : -1);
    }
  }, 100);
}

function drawWager() {
  const bank = game.q.bank || 0;
  game.score = bank;
  const step = Math.max(10, Math.round(bank / 20 / 10) * 10);
  stage(`${stageTop('Double or nothing')}
    <div class="qs-q">One last question, and you can bet on it.</div>
    <p class="qs-hint">The deep cut is wide open: name anything that fits. Get it right and you win your bet on top. Miss it and you lose the bet.</p>
    <div class="wager">
      <div class="wager-amt" id="wAmt">${money(0)}</div>
      <input type="range" id="wRange" min="0" max="${bank}" step="${step}" value="0" aria-label="How much to bet">
      <div class="qs-row"><button class="ghost small" data-w="0">Nothing</button><button class="ghost small" data-w="0.5">Half</button><button class="ghost small" data-w="1">Everything</button></div>
      <button id="wGo">Bet ${money(0)}</button>
    </div>`);
  const set = (v) => { $('#wRange').value = v; $('#wAmt').textContent = money(v); $('#wGo').textContent = Number(v) ? `Bet ${money(v)}` : 'No bet, just play'; };
  set(0);
  $('#wRange').addEventListener('input', (e) => set(e.target.value));
  document.querySelectorAll('[data-w]').forEach((b) => b.addEventListener('click', () => set(Math.round(bank * Number(b.dataset.w)))));
  $('#wGo').addEventListener('click', async () => {
    $('#wGo').disabled = true;
    try { await api('/api/quiz', { action: 'wager', name: me, ...quizArgs(game.p), amount: Number($('#wRange').value) }); nextQuestion(); }
    catch (e) { if (/sync/i.test(e.message)) nextQuestion(); else { $('#wGo').disabled = false; alert(e.message); } }
  });
}

async function sendAnswer(choice) {
  if (game.answered) return;
  game.answered = true;
  clearInterval(game.tick);
  document.querySelectorAll('.qs-opt, .qs-ev, #ordGo, #ordReset').forEach((b) => { b.disabled = true; });
  try {
    const r = await api('/api/quiz', { action: 'answer', name: me, ...quizArgs(game.p), i: game.q.i, choice });
    game.score = r.score;
    if (game.q.type === 'order') {
      document.querySelectorAll('.qs-ev').forEach((b) => {
        const e = +b.dataset.e;
        const rightPos = r.answer.indexOf(e);
        b.querySelector('.ev-n').textContent = rightPos + 1;
        b.classList.add(Array.isArray(choice) && choice[rightPos] === e ? 'right' : 'wrong');
      });
    } else {
      document.querySelectorAll('.qs-opt').forEach((b) => {
        const c = +b.dataset.c;
        if (c === r.answer) b.classList.add('right');
        else if (c === choice) b.classList.add('wrong');
      });
    }
    const verdict = r.correct ? `+${money(r.points)}${r.streak >= 3 ? ', streak bonus' : ''}`
      : r.timedOut ? 'Out of time'
      : game.q.type === 'order' && r.partial ? `${r.partial} of 4 in place, +${money(r.points)}` : 'Not quite';
    $('#qsFeedback').innerHTML = `<div class="${r.correct ? 'good' : 'bad'}">${verdict}</div>${r.explain ? `<div class="qs-explain">${esc(r.explain)}</div>` : ''}`;
    document.querySelector('.qs-score').textContent = money(game.score);
    setTimeout(() => (r.done ? finishGame() : nextQuestion()), r.correct ? 1700 : 2800);
  } catch (e) {
    if (/sync/i.test(e.message)) return nextQuestion();
    $('#qsFeedback').innerHTML = `<div class="bad">${esc(e.message)}</div>`;
  }
}

async function sendDeep(text) {
  if (game.answered) return;
  game.answered = true;
  clearInterval(game.tick);
  try {
    const r = await api('/api/quiz', { action: 'deep', name: me, ...quizArgs(game.p), text });
    game.score = r.score;
    const bet = r.wager ? (r.valid ? ` and you win your ${money(r.wager)} bet` : `. You lose your ${money(r.wager)} bet`) : '';
    $('#qsFeedback').innerHTML = `<div class="${r.valid ? 'good' : 'bad'}">${r.valid ? `“${esc(r.match)}” counts, +${money(r.points)}${bet}${r.points >= 300 ? '. Nobody else has said it yet.' : '.'}` : `${text ? "That one doesn't count" : 'Out of time'}${bet}.`}</div>`;
    document.querySelector('.qs-score').textContent = money(game.score);
    setTimeout(finishGame, 2600);
  } catch (e) {
    if (/sync/i.test(e.message)) return nextQuestion();
    $('#qsFeedback').innerHTML = `<div class="bad">${esc(e.message)}</div>`;
  }
}

async function finishGame() {
  clearInterval(game?.tick);
  stage(`<div class="qs-marquee">That's a wrap</div><p>Counting the receipts…</p>`);
  await fetchQuizStatus(game.p, true);
  await load();
  closeStage();
  openPanel('quiz', true);
}

// ---------- the to-do list: what you should do next ----------
const shortDate = (d) => fmtDate(d, { weekday: 'short', hour: undefined, minute: undefined });
function todos() {
  if (!me || !state.meta.members.length) return [];
  const out = [];
  const add = (text, panel, cls = '') => out.push({ text, panel, cls });
  const mode = state.meta.mode || 'vote';
  const k = myKey();
  // after a movie
  const p = currentWatchedPick();
  if (p && Date.now() - p.at < 120 * 86400000) {
    const mv = movieFor(p);
    if (mv && !myReview(p)) add(`Rate <b>${esc(mv.title)}</b>`, 'review', 'hot');
    const q = state.quizzes?.[p.mode === 'recommend' ? `${p.at}:${mv?.id}` : String(p.at)];
    const done = (q?.board || []).some((b) => b.key === k && b.done);
    if (mv?.id && !done) add(`Play the <b>${esc(mv.title)}</b> quiz`, 'quiz', 'hot');
  }
  // this month
  if (!state.pastDeadline) {
    if (mode === 'random' && !state.round) {
      if (hatPool().length) add('Draw this month\'s movie', 'month', 'hot');
    } else if (mode === 'recommend') {
      if (!state.recs.some((r) => r.key === k)) add('Recommend a movie you love', 'month');
      if (!state.recChoices.some((c) => c.key === k) && state.recs.some((r) => r.key !== k)) add('Pick a movie to watch from the recommendations', 'month', 'hot');
    } else if (mode === 'vote') {
      if (isPicker() && !state.round) add('It\'s your turn: choose 1 to 3 movies', 'month', 'hot');
      else if (state.round && !state.votes.some((v) => v.key === k && v.choice != null)) add('Vote on this month\'s movie', 'month', 'hot');
    }
    if (state.dates.length && !state.dateVotes.some((v) => v.key === k)) add(`Say which nights you can make${state.deadline ? `, by ${esc(shortDate(state.deadline))}` : ''}`, 'month');
  }
  if ((state.watchlists.find((w) => w.key === k)?.movies.length || 0) < 3) add('Add a few movies to your watchlist', 'watch');
  return out;
}

function renderTodo() {
  const el = $('#todo');
  if (!me) { el.classList.add('hidden'); return; }
  const list = todos();
  const next = state.picks[0]?.date && state.picks[0].date > state.now ? state.picks[0] : null;
  let h;
  if (list.length) {
    h = `<div class="todo-title">Your move</div>` + list.map((t, i) => `<button class="todo-item ${t.cls}" data-go="${t.panel}"><span class="dot"></span><span>${t.text}</span><span class="arrow">→</span></button>`).join('');
  } else {
    h = `<div class="todo-done">Nothing to do right now.${next ? ` Next up is <b>${esc(next.mode === 'recommend' ? 'recommendation night' : next.title)}</b>, ${esc(fmtDate(next.date))}.` : ''}</div>`;
  }
  if (el.dataset.html === h) return;
  el.dataset.html = h;
  el.innerHTML = h;
  el.classList.remove('hidden');
  el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => openPanel(b.dataset.go, true)));
}

// ---------- collapsible sections ----------
let panelPrefs = {};
try { panelPrefs = JSON.parse(store.get('mdm_panels') || '{}'); } catch { panelPrefs = {}; }

function setPanelOpen(pn, open, remember) {
  pn.classList.toggle('open', open);
  pn.querySelector('.panel-head').setAttribute('aria-expanded', String(open));
  if (remember) { panelPrefs[pn.dataset.panel] = open; store.set('mdm_panels', JSON.stringify(panelPrefs)); }
}
function openPanel(name, scroll) {
  const pn = document.querySelector(`.panel[data-panel="${name}"]`);
  if (!pn) return;
  setPanelOpen(pn, true, true);
  if (scroll) pn.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function panelSummary(name) {
  const k = myKey();
  switch (name) {
    case 'latest': {
      const p = state.picks[0];
      if (!p) return '';
      return p.mode === 'recommend' ? 'recommendations' : `${p.title}${p.date ? `, ${shortDate(p.date)}` : ''}`;
    }
    case 'review': {
      const p = currentWatchedPick();
      const mv = p && movieFor(p);
      return p && mv ? (myReview(p) ? 'see what everyone said' : `rate ${mv.title}`) : '';
    }
    case 'quiz': {
      const p = currentWatchedPick();
      const mv = p && movieFor(p);
      const q = p && state.quizzes?.[p.mode === 'recommend' ? `${p.at}:${mv?.id}` : String(p.at)];
      const mine = (q?.board || []).find((b) => b.key === k && b.done);
      return mine ? `you grossed ${money(mine.depth)}` : mv ? `${mv.title}, waiting for you` : '';
    }
    case 'month': {
      const mode = state.meta.mode || 'vote';
      const bits = [MODE_LABEL[mode].toLowerCase()];
      if (mode === 'random' && state.round) bits.push(`it's ${state.round.options[0].title}`);
      else if (state.deadline && !state.pastDeadline) bits.push(`vote by ${shortDate(state.deadline)}`);
      return bits.join(', ');
    }
    case 'watch': {
      const n = state.watchlists.find((w) => w.key === k)?.movies.length || 0;
      const all = state.watchlists.reduce((t, w) => t + w.movies.length, 0);
      return me ? `${n} on yours, ${all} in all` : `${all} movies`;
    }
    case 'out': {
      const plans = state.outings.filter((o) => o.people.length).length;
      const n = theaters?.bam?.length || 0;
      return plans ? `${plans} plan${plans === 1 ? '' : 's'} so far` : n ? `${n} films at BAM` : 'BAM showtimes';
    }
    case 'stats': return 'who picks well, who knows their movies';
    case 'past': return `${state.picks.length} movie${state.picks.length === 1 ? '' : 's'}`;
    case 'recent': return `${Object.keys(state.letterboxd || {}).length} linked`;
    default: return '';
  }
}

function setupPanels() {
  document.querySelectorAll('.panel').forEach((pn) => {
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'panel-head';
    head.innerHTML = '<span class="panel-title"></span><span class="panel-sum"></span><span class="chev" aria-hidden="true"></span>';
    head.addEventListener('click', () => setPanelOpen(pn, !pn.classList.contains('open'), true));
    pn.prepend(head);
    const name = pn.dataset.panel;
    setPanelOpen(pn, name in panelPrefs ? panelPrefs[name] : pn.dataset.open === '1', false);
  });
}

let syncing = false;
function syncPanels() {
  if (syncing) return;
  syncing = true;
  document.querySelectorAll('.panel').forEach((pn) => {
    const sec = pn.querySelector('section');
    const hidden = !sec || sec.classList.contains('hidden') || !sec.innerHTML.trim();
    pn.classList.toggle('hidden', hidden);
    const h2 = sec?.querySelector(':scope > h2');
    const title = h2 ? h2.textContent : '';
    const t = pn.querySelector('.panel-title');
    if (t.textContent !== title) t.textContent = title;
    const sum = panelSummary(pn.dataset.panel);
    const se = pn.querySelector('.panel-sum');
    if (se.textContent !== sum) se.textContent = sum;
  });
  syncing = false;
}
setupPanels();
new MutationObserver(() => requestAnimationFrame(() => { syncPanels(); renderTodo(); }))
  .observe($('main'), { childList: true, subtree: true });

load();
loadTheaters();
// refresh every 30s, but never while someone is typing or lining up options
setInterval(() => {
  const typing = document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
  if (document.visibilityState === 'visible' && !typing && !draft) load();
}, 30000);
