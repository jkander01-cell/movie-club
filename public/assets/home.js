import { $, esc, api, store, posterImg, label, movieSearch, announcement } from './common.js';

let state = { meta: { theme: '', members: [], turn: 0 }, picker: '', round: null, votes: [], dates: [], dateVotes: [], deadline: '', pastDeadline: false, now: '', picks: [], watchlists: [], letterboxd: {} };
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
  $('#past').innerHTML = past.map((p) => `<div class="row">${posterImg(p)}
    <div class="grow"><div class="t">${esc(label(p))}</div>
    <small>${esc(p.by)}'s pick${p.options?.length > 1 ? ` · beat ${p.options.filter((o) => o.title !== p.title).map((o) => esc(o.title)).join(', ')}` : ''}${p.theme ? ' · ' + esc(p.theme) : ''}</small></div>
    <small>${new Date(p.at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</small></div>`).join('');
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

load();
// refresh every 30s, but never while someone is typing or lining up options
setInterval(() => {
  const typing = document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
  if (document.visibilityState === 'visible' && !typing && !draft) load();
}, 30000);
