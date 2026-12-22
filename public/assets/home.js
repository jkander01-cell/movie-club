import { $, esc, api, store, posterImg, label, movieSearch, announcement } from './common.js';

let state = { meta: { theme: '', members: [], turn: 0 }, picker: '', round: null, votes: [], dates: [], dateVotes: [], deadline: '', pastDeadline: false, now: '', picks: [], watchlists: [], letterboxd: {}, reviews: [], outings: [] };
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
  renderStats();
  renderPlans();
  hydrateInfo();
}

// ---------- who are you ----------
function renderWho() {
  const members = state.meta.members;
  const wrap = $('#whoWrap');
  if (document.activeElement && wrap.contains(document.activeElement)) return;
  if (members.length) {
    wrap.innerHTML = `<select id="who"><option value="">Pick your name…</option>${members.map((m) =>
      `<option ${slug(m) === myKey() ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`;
    $('#who').onchange = (e) => setMe(e.target.value);
  } else {
    wrap.innerHTML = `<input id="who" maxlength="40" placeholder="Your name" value="${esc(me)}">`;
    $('#who').onchange = (e) => setMe(e.target.value.trim());
  }
}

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
  el.innerHTML = `<h2>Latest pick</h2>
    <div class="pick" style="align-items:flex-start">${posterImg(p, 'poster big', 'w342')}
      <div>
        <div class="title">${esc(p.title)}</div>
        <div class="note">${p.year ? esc(p.year) + ' · ' : ''}${esc(p.by)}'s pick${p.options?.length > 1 ? ` · won with ${p.votes} of ${p.totalVotes} votes${p.tie ? ' (tie broken at random)' : ''}` : ''}</div>
        ${p.date ? `<div class="when">📅 ${esc(fmtDate(p.date))} <a href="${calendarLink(p)}" target="_blank" rel="noopener">Add to calendar</a></div>` : ''}
        ${p.why ? `<div class="why">“${esc(p.why)}” <b>— ${esc(p.by)}</b></div>` : ''}
        ${infoBlock(p)}
        ${p.theme ? `<div class="tag">Theme: ${esc(p.theme)}</div>` : ''}
        <div><button class="ghost" id="copyPick">Copy for the group chat</button>
        ${p.id ? `<a class="btn ghost" href="https://www.themoviedb.org/movie/${p.id}" target="_blank" rel="noopener">Details</a>` : ''}</div>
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
  let h = deadlineBanner();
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
  if (next.length) h += `<p class="note" style="margin-bottom:0">Up next: ${next.map(esc).join(' → ')}</p>`;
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
        <small class="note">${counts[i]} vote${counts[i] === 1 ? '' : 's'}${m.id ? ` · <a href="https://www.themoviedb.org/movie/${m.id}" target="_blank" rel="noopener">details</a>` : ''}</small>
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
        <small class="note">${who.length ? `Works for ${who.map(esc).join(', ')}` : 'No one yet'}</small></div>
      ${closed ? '' : `<button class="small ${on ? '' : 'ghost'}" data-dvote="${i}" ${!me ? 'disabled' : ''}>${on ? '✓ Works' : 'Works for me'}</button>`}
    </div>`;
  }).join('');
  return `<h3 class="sub">When should we watch?</h3>
    ${closed ? '' : '<p class="note" style="margin-top:0">Tap every date that works for you.</p>'}
    ${rows}
    ${closed ? '' : `<button class="small ghost" data-dnone="1" ${!me ? 'disabled' : ''} style="margin-top:8px">${mineDates && !mineDates.length ? '✓ None of these work' : 'None of these work'}</button>`}`;
}

// days between two 'YYYY-MM-DD...' strings
const daysBetween = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);

function deadlineBanner() {
  if (!state.dates.length) return '<div class="deadline muted">The organizer hasn\'t set this month\'s dates yet.</div>';
  const dl = state.deadline;
  const left = daysBetween(state.now, dl);
  if (state.pastDeadline) return `<div class="deadline muted">Voting closed ${esc(fmtDate(dl, { weekday: 'short', hour: undefined, minute: undefined }))}.</div>`;
  const when = fmtDate(dl, { weekday: 'long', hour: undefined, minute: undefined });
  const soon = left <= 2;
  return `<div class="deadline ${soon ? 'soon' : ''}">Vote by <b>${esc(when)}</b> · ${left <= 0 ? 'last day' : `${left} day${left === 1 ? '' : 's'} left`}</div>`;
}

function waitingNote() {
  const hasRound = !!state.round;
  const hasDates = state.dates.length > 0;
  if (!hasRound && !hasDates) return '';
  const waiting = state.meta.members.filter((m) => {
    const k = slug(m);
    const movieOk = !hasRound || state.votes.some((v) => v.key === k && v.choice != null);
    const datesOk = !hasDates || state.dateVotes.some((v) => v.key === k);
    return !(movieOk && datesOk);
  });
  if (state.pastDeadline) return '';
  return `<p class="note">${waiting.length ? `Waiting on ${waiting.map(esc).join(', ')}` : 'Everyone has voted'}.
    Voting closes when everyone has voted${state.deadline ? ', or at the deadline' : ''}.</p>`;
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
function renderWatch() {
  const mk = myKey();
  const lists = [...state.watchlists];
  if (mk && !lists.some((w) => w.key === mk)) lists.unshift({ key: mk, name: me, movies: [] });
  if (!viewing || !lists.some((w) => w.key === viewing)) viewing = mk || lists[0]?.key || '';

  $('#chips').innerHTML = lists.length
    ? lists.map((w) => `<button class="chip ${w.key === viewing ? 'on' : ''}" data-k="${esc(w.key)}">${w.key === mk ? 'Mine' : esc(w.name)} · ${w.movies.length}</button>`).join('')
    : '<span class="note">Pick your name at the top to start a watchlist.</span>';
  $('#chips').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { viewing = b.dataset.k; renderWatch(); }));

  const mine = viewing && viewing === mk;
  $('#myAdd').classList.toggle('hidden', !mine);
  const movies = lists.find((w) => w.key === viewing)?.movies || [];
  const canOffer = isPicker() && (draft || !state.round);
  $('#watchGrid').innerHTML = movies.length
    ? movies.map((m, i) => `<div class="item">${posterImg(m)}<div class="t">${esc(label(m))}</div>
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
    return `<div class="row">${posterImg(p)}
      <div class="grow"><div class="t">${esc(label(p))}</div>
      <small>${esc(p.by)}'s pick${p.options?.length > 1 ? ` · beat ${p.options.filter((o) => o.title !== p.title).map((o) => esc(o.title)).join(', ')}` : ''}${p.theme ? ' · ' + esc(p.theme) : ''}</small>
      ${v.n ? `<small><span class="stars">${starText(v.avg)}</span> ${v.avg.toFixed(1)} from ${v.n}</small>` : ''}</div>
      <div class="past-side"><small>${new Date(p.date || p.at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</small>
      <button class="small ghost" data-rate="${p.at}">${mine ? 'Verdict' : 'Rate it'}</button></div></div>`;
  }).join('');
  $('#past').querySelectorAll('[data-rate]').forEach((b) => b.addEventListener('click', () => {
    reviewTarget = Number(b.dataset.rate);
    reviewDraft = null;
    renderReview();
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
            <small class="note">${m.because.length ? `Like ${m.because.map(esc).join(' and ')}` : 'Well reviewed'}${m.rating ? ` · ★ ${m.rating.toFixed(1)}` : ''}</small>
            <div class="providers">${m.streaming.map(logo).join('')}<span class="note">${esc(m.streaming.map((p) => p.name).slice(0, 2).join(', '))}</span></div>
          </div>
          <button class="small" data-idea="${i}" ${draft.length >= 3 || draft.some((d) => d.id === m.id) ? 'disabled' : ''}>${draft.some((d) => d.id === m.id) ? 'Added' : 'Add'}</button></div>`).join('')
      : `<div class="note">No matches streaming${chosen.length ? ' on your services' : ''} this time. Try "More ideas"${chosen.length ? ' or add more services' : ''}.</div>`;
  }
  let theaterList = '';
  if (ideas.theaters?.length && !ideas.loading) {
    theaterList = `<h3 class="sub">In theaters now</h3>` + ideas.theaters.map((m, i) => `<div class="idea">${posterImg(m)}
        <div class="grow"><div class="t">${esc(label(m))}</div>
          <small class="note">${m.bam ? `<b>Playing at BAM</b>` : 'In theaters'}${m.because.length ? ` · Like ${m.because.map(esc).join(' and ')}` : ''}${m.rating ? ` · ★ ${m.rating.toFixed(1)}` : ''}</small></div>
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
  const meta = [d.genres.slice(0, 3).join(', '), rt].filter(Boolean).join(' · ');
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
  return `<div class="theater">🎟️ <b>In theaters.</b>
    ${t.bam ? `<a href="${esc(t.bam.url)}" target="_blank" rel="noopener"><b>Playing at BAM</b> — showtimes & tickets</a>`
      : '<span class="note">Not on BAM\'s Now Playing list.</span>'}
    <div class="note"><a href="${esc(t.google)}" target="_blank" rel="noopener">All showtimes near ${esc(t.zip)}</a> · <a href="${esc(t.fandango)}" target="_blank" rel="noopener">Fandango</a></div>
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
            <small><span class="stars">${stars(e.rating)}</span>${e.liked ? ' ♥' : ''}${e.rewatch ? ' · rewatch' : ''}</small></div>
            <small>${e.watched ? new Date(e.watched + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}</small></div>`).join('')
        : '<div class="note">Nothing logged recently.</div>';
      const latest = entries[0];
      return `<details class="lb" data-k="${esc(key)}" ${open.has(key) ? 'open' : ''}>
        <summary><span class="who">${esc(nameFor(key))}</span>
          <span class="note">${d && !d.error ? `${entries.length} recent${latest ? ` · last: ${esc(latest.title)}` : ''}` : ''}</span></summary>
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
const myReview = (p) => reviewsFor(p).find((r) => r.key === myKey());
const watchedHappened = (p) => !p.date || p.date <= state.now;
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
  const each = v.w.map((r) => `<span class="note">${esc(r.name)} <span class="stars">${starText(r.stars)}</span></span>`).join(' · ');
  return `${v.n ? `<div class="verdict-score"><span class="stars big">${starText(v.avg)}</span> <b>${v.avg.toFixed(1)}</b> <span class="note">from ${v.n} ${v.n === 1 ? 'person' : 'people'}${v.n > 1 && v.sd >= 1.25 ? ' · divisive!' : ''}</span></div>
    <div style="margin:4px 0 8px">${each}</div>` : ''}
    ${rows}${takes}
    ${v.skipped.length ? `<p class="note">Didn't watch: ${v.skipped.map((r) => esc(r.name)).join(', ')}</p>` : ''}`;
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

function renderReview() {
  const el = $('#reviewCard');
  const eligible = state.picks.filter(watchedHappened);
  if (!eligible.length || !me) { el.classList.add('hidden'); return; }
  let p = reviewTarget ? state.picks.find((x) => x.at === reviewTarget) : null;
  if (!p) p = eligible.find((x) => !myReview(x) && Date.now() - x.at < 120 * 86400000) || eligible[0];
  const mine = myReview(p);
  const answered = reviewsFor(p).length;
  el.classList.remove('hidden');
  let h = `<h2>${mine ? 'The verdict' : 'How was it?'}</h2>
    <div class="rev-head">${posterImg(p)}
      <div class="grow"><div class="t" style="font-size:20px">${esc(label(p))}</div>
      <small class="note">${esc(p.by)}'s pick${p.date ? ' · ' + esc(fmtDate(p.date, { hour: undefined, minute: undefined })) : ''}</small>
      <div>${lbLink(p)}</div></div></div>`;
  if (mine && !reviewDraft) {
    h += verdictHtml(p);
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
  $('#statsCard').classList.toggle('hidden', !scored.length);
  if (!scored.length) return;
  const year = state.now.slice(0, 4) || String(new Date().getFullYear());

  // picker scoreboard
  const by = {};
  for (const { p, v } of scored) (by[p.by] ||= []).push({ p, avg: v.avg });
  const board = Object.entries(by).map(([name, list]) => ({
    name, n: list.length, avg: list.reduce((t, x) => t + x.avg, 0) / list.length,
    best: list.sort((a, b) => b.avg - a.avg)[0],
  })).sort((a, b) => b.avg - a.avg);
  let h = `<h3 class="sub" style="margin-top:0">Whose picks land best</h3>` + board.map((b, i) => `<div class="row">
      <div class="rank">${i + 1}</div>
      <div class="grow"><div class="t">${esc(b.name)}</div><small>${b.n} pick${b.n === 1 ? '' : 's'} · best: ${esc(b.best.p.title)}</small></div>
      <div><span class="stars">${starText(b.avg)}</span> <b>${b.avg.toFixed(1)}</b></div></div>`).join('');

  // year wrap-up
  const yr = scored.filter(({ p }) => String(p.date || new Date(p.at).toISOString()).startsWith(year));
  if (yr.length) {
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
        <div class="stat"><div class="k">Top rated</div><div class="t">${esc(top.p.title)}</div><small class="note">${top.v.avg.toFixed(1)}★ · ${esc(top.p.by)}'s pick</small></div>
        ${divisive && divisive.v.sd > 0 ? `<div class="stat"><div class="k">Most divisive</div><div class="t">${esc(divisive.p.title)}</div><small class="note">ratings from ${Math.min(...divisive.v.w.map((r) => r.stars))}★ to ${Math.max(...divisive.v.w.map((r) => r.stars))}★</small></div>` : ''}
        <div class="stat"><div class="k">Movies watched</div><div class="t">${yearPicks.length}</div><small class="note">${yr.length} rated</small></div>
        ${topFeel ? `<div class="stat"><div class="k">The club's vibe</div><div class="t">${esc(topFeel[0])}</div><small class="note">most-picked feeling</small></div>` : ''}
      </div>
      <div style="margin-top:10px">${Object.values(people).sort((a, b) => b.watched - a.watched).map((x) => `<div class="row"><div class="grow t">${esc(x.name)}</div>
        <small>watched ${x.watched} of ${yearPicks.length}${x.stars.length ? ` · gives ${(x.stars.reduce((t, s) => t + s, 0) / x.stars.length).toFixed(1)}★ on average` : ''}</small></div>`).join('')}</div>`;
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
        <small>${esc(fmtShow(o.start))}${o.venue ? ' · ' + esc(o.venue) : ''}</small>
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
      <div class="grow"><b>${esc(fmtShow(s.start))}</b> <small class="note">${esc(s.venue)}${s.soldOut ? ' · sold out' : ''}</small>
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
          <small class="note">${f.nowPlaying ? '<b>Now playing</b>' : esc(f.status)}${f.runtime ? ` · ${f.runtime} min` : ''}${f.price ? ` · $${f.price}` : ''}${t?.votes > 30 ? ` · ★ ${t.rating.toFixed(1)} TMDB` : ''}</small>
          ${f.blurb ? `<div class="blurb">${esc(f.blurb)}</div>` : ''}
          <div class="links"><a href="${esc(f.bamUrl)}" target="_blank" rel="noopener">BAM page ↗</a>${t ? ` · <a href="https://www.themoviedb.org/movie/${t.id}" target="_blank" rel="noopener">TMDB</a> · <a href="https://letterboxd.com/tmdb/${t.id}/" target="_blank" rel="noopener">Letterboxd</a>` : ''}</div>
        </div></div>
      ${screeningChips(f)}
    </div>`;
  }).join('') || '<p class="note">Couldn\'t load BAM\'s schedule right now.</p>';
  if (bam.length > 4) h += `<button class="ghost small" id="bamAll">${showAllBam ? 'Show fewer' : `Show all ${bam.length} at BAM`}</button>`;
  if (theaters.elsewhere?.length) {
    h += `<details class="lb" style="margin-top:12px"><summary><span class="who">Elsewhere in theaters</span><span class="note">${theaters.elsewhere.length} picks</span></summary><div class="lb-body">`
      + theaters.elsewhere.map((m) => `<div class="row">${posterImg(m)}<div class="grow"><div class="t">${esc(label(m))}</div>
        <small>${m.rating ? `★ ${m.rating.toFixed(1)} TMDB · ` : ''}<a href="${esc(m.links.google)}" target="_blank" rel="noopener">Showtimes near ${esc(m.links.zip)}</a></small></div></div>`).join('')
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

load();
loadTheaters();
// refresh every 30s, but never while someone is typing or lining up options
setInterval(() => {
  const typing = document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
  if (document.visibilityState === 'visible' && !typing && !draft) load();
}, 30000);
