import { $, esc, api, store, posterImg, label, movieSearch, announcement } from './common.js';

let state = { meta: { theme: '', members: [], turn: 0 }, picker: '', round: null, votes: [], picks: [], watchlists: [] };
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
  } catch (e) {
    $('#month').innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

function render() {
  renderWho();
  renderTheme();
  renderLatest();
  renderMonth();
  renderWatch();
  renderPast();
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
  el.innerHTML = `<h2>Now showing</h2>
    <div class="pick">${posterImg(p, 'poster big', 'w342')}
      <div>
        <div class="title">${esc(p.title)}</div>
        <div class="note">${p.year ? esc(p.year) + ' · ' : ''}${esc(p.by)}'s pick${p.options?.length > 1 ? ` · won with ${p.votes} of ${p.totalVotes} votes${p.tie ? ' (tie broken at random)' : ''}` : ''}</div>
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
  let h = `<div class="turn">It's <b>${esc(state.picker)}</b>'s turn to pick${isPicker() ? ' — that\'s you!' : '.'}</div>`;

  if (isPicker() && (!round || draft)) {
    h += pickerForm();
  } else if (!round) {
    h += `<p class="note">Waiting for ${esc(state.picker)} to choose up to 3 movies. Then everyone votes.</p>`;
  } else {
    h += votingView(round);
  }
  if (next.length) h += `<p class="note" style="margin-bottom:0">Up next: ${next.map(esc).join(' → ')}</p>`;
  el.innerHTML = h;
  wireMonth();
}

function pickerForm() {
  if (!draft) draft = state.round ? [...state.round.options] : [];
  return `<p>Choose 1 to 3 movies. Everyone votes, and the winner is this month's movie.${state.round ? ' <b>Changing your options resets the votes.</b>' : ''}</p>
    <div id="draft">${draft.map((m, i) => `<div class="row">${posterImg(m)}<div class="grow t">${esc(label(m))}</div>
      <button class="small ghost" data-rm="${i}">Remove</button></div>`).join('') || '<div class="note">No movies yet.</div>'}</div>
    ${draft.length < 3 ? `<label for="oq">Add a movie (${draft.length}/3)</label>
      <div class="search"><input id="oq" placeholder="Search a title…" autocomplete="off"><div id="oqResults" class="results"></div></div>` : ''}
    <button id="openVote" ${draft.length ? '' : 'disabled'}>${draft.length === 1 ? "That's the one" : 'Open voting'}</button>
    ${state.round ? '<button class="ghost" id="cancelEdit">Cancel</button>' : ''}
    <div id="monthErr" class="err"></div>`;
}

function votingView(round) {
  const counts = round.options.map((_, i) => state.votes.filter((v) => v.choice === i).length);
  const mine = state.votes.find((v) => v.key === myKey());
  const voted = new Set(state.votes.map((v) => v.key));
  const waiting = state.meta.members.filter((m) => !voted.has(slug(m)));
  const total = state.votes.length || 1;
  const single = round.options.length === 1;

  let h = `<p>${esc(round.picker)} ${single ? 'picked one movie. Vote to lock it in.' : `picked ${round.options.length} options. Vote for the one you want to watch.`}</p>`;
  h += round.options.map((m, i) => `<div class="option ${mine && mine.choice === i ? 'mine' : ''}">
      ${posterImg(m, 'poster', 'w185')}
      <div class="grow">
        <div class="t">${esc(label(m))}</div>
        <div class="bar"><i style="width:${Math.round((counts[i] / total) * 100)}%"></i></div>
        <small class="note">${counts[i]} vote${counts[i] === 1 ? '' : 's'}${m.id ? ` · <a href="https://www.themoviedb.org/movie/${m.id}" target="_blank" rel="noopener">details</a>` : ''}</small>
      </div>
      <button data-vote="${i}" ${!me ? 'disabled' : ''}>${mine && mine.choice === i ? '✓ Your vote' : 'Vote'}</button>
    </div>`).join('');
  h += `<p class="note">${state.votes.length} voted${waiting.length ? ` · waiting on ${waiting.map(esc).join(', ')}` : ''}. Voting closes when everyone's in.</p>`;
  if (!me) h += '<p class="note">Pick your name at the top to vote.</p>';
  if (isPicker()) h += '<button class="ghost" id="editOptions">Change my options</button>';
  h += '<div id="monthErr" class="err"></div>';
  return h;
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
  $('#editOptions')?.addEventListener('click', () => { draft = [...state.round.options]; renderMonth(); });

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
      if (!draft) draft = state.round ? [...state.round.options] : [];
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

load();
// refresh every 30s, but never while someone is typing or lining up options
setInterval(() => {
  const typing = document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
  if (document.visibilityState === 'visible' && !typing && !draft) load();
}, 30000);
