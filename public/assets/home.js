import { $, esc, api, store, posterImg, label, movieSearch, announcement } from './common.js';

let state = { meta: { theme: '', size: 6 }, suggestions: [], picks: [], watchlists: [] };
let chosen = null;      // movie picked in the suggest search
let viewing = '';       // whose watchlist is shown (slug)

const slug = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const myName = () => $('#name').value.trim();
const myKey = () => slug(myName());

$('#name').value = store.get('mdm_name');
$('#name').addEventListener('input', () => {
  store.set('mdm_name', myName());
  viewing = myKey();
  render();
});
viewing = myKey();

async function load() {
  try {
    state = await api('/api/state');
    render();
  } catch (e) {
    $('#pool').innerHTML = `<div class="err">${esc(e.message)}</div>`;
  }
}

function render() {
  renderTheme();
  renderLatest();
  renderSuggest();
  renderPool();
  renderWatch();
  renderPast();
}

function renderTheme() {
  const t = state.meta.theme;
  $('#themeCard').classList.toggle('hidden', !t);
  $('#themeText').textContent = t;
}

function renderLatest() {
  const p = state.picks[0];
  const el = $('#latest');
  el.classList.toggle('hidden', !p);
  if (!p) return;
  el.innerHTML = `<h2>Now showing</h2>
    <div class="pick">${posterImg(p, 'poster big', 'w342')}
      <div>
        <div class="title">${esc(p.title)}</div>
        <div class="note">${p.year ? esc(p.year) + ' · ' : ''}suggested by ${esc(p.by)}</div>
        ${p.note ? `<div style="margin-top:6px">“${esc(p.note)}”</div>` : ''}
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

function renderSuggest() {
  const mine = state.suggestions.find((s) => s.key === myKey());
  const cur = $('#current');
  $('#suggestHead').textContent = mine && !mine.picked ? 'Your suggestion' : 'Suggest a movie';
  if (mine && !mine.picked) {
    cur.classList.remove('hidden');
    cur.innerHTML = `<div class="chosen">${posterImg(mine.movie)}<div class="grow"><div class="t">${esc(label(mine.movie))}</div>
      <small class="note">It's in the hat. Search below to swap it for something else.</small></div>
      <button class="small ghost" id="withdraw">Take it out</button></div>`;
    $('#withdraw').onclick = async () => {
      try { await api('/api/suggest', { name: myName(), withdraw: true }); load(); }
      catch (e) { $('#suggestErr').textContent = e.message; }
    };
  } else {
    cur.classList.add('hidden');
    cur.innerHTML = '';
  }
  $('#chosen').innerHTML = chosen
    ? `<div class="chosen">${posterImg(chosen)}<div class="grow t">${esc(label(chosen))}</div><button class="small ghost" id="unchoose">Change</button></div>`
    : '';
  if (chosen) $('#unchoose').onclick = () => { chosen = null; renderSuggest(); };
  $('#submit').disabled = !chosen || !myName();
  $('#submit').textContent = mine && !mine.picked ? 'Swap my suggestion' : 'Put it in the hat';
}

movieSearch($('#q'), $('#qResults'), (m) => { chosen = m; renderSuggest(); });

$('#submit').addEventListener('click', async () => {
  $('#suggestErr').textContent = '';
  if (!myName()) { $('#suggestErr').textContent = 'Add your name first.'; return; }
  $('#submit').disabled = true;
  try {
    await api('/api/suggest', { name: myName(), movie: chosen, note: $('#why').value });
    chosen = null;
    $('#why').value = '';
    await load();
  } catch (e) {
    $('#suggestErr').textContent = e.message;
    $('#submit').disabled = false;
  }
});

function renderPool() {
  const all = state.suggestions;
  const live = all.filter((s) => !s.picked);
  const size = state.meta.size || 6;
  $('#poolCount').textContent = `${live.length} of ${size} members have a movie in the hat`;
  $('#poolBar').style.width = Math.min(100, Math.round((live.length / size) * 100)) + '%';
  $('#pool').innerHTML = all.length
    ? all.map((s) => `<div class="row ${s.picked ? 'done' : ''}">${posterImg(s.movie)}
        <div class="grow"><div class="t">${esc(label(s.movie))}</div>
        ${s.note ? `<small>“${esc(s.note)}”</small>` : ''}</div>
        <small>${esc(s.name)}${s.picked ? '<br>picked' : ''}</small></div>`).join('')
    : '<div class="note">The hat is empty. Be the first.</div>';
}

function renderWatch() {
  const me = myKey();
  const lists = [...state.watchlists];
  if (me && !lists.some((w) => w.key === me)) lists.unshift({ key: me, name: myName(), movies: [] });
  if (!viewing || !lists.some((w) => w.key === viewing)) viewing = me || lists[0]?.key || '';

  $('#chips').innerHTML = lists.length
    ? lists.map((w) => `<button class="chip ${w.key === viewing ? 'on' : ''}" data-k="${esc(w.key)}">${w.key === me ? 'Mine' : esc(w.name)} · ${w.movies.length}</button>`).join('')
    : '<span class="note">Add your name above to start a watchlist.</span>';
  $('#chips').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { viewing = b.dataset.k; renderWatch(); }));

  const isMine = viewing && viewing === me;
  $('#myAdd').classList.toggle('hidden', !isMine);
  const list = lists.find((w) => w.key === viewing);
  const movies = list?.movies || [];
  $('#watchGrid').innerHTML = movies.length
    ? movies.map((m, i) => `<div class="item">${posterImg(m)}<div class="t">${esc(label(m))}</div>
        ${isMine
          ? `<button data-a="suggest" data-i="${i}">Suggest</button><button class="ghost" data-a="remove" data-i="${i}">✕</button>`
          : `<button class="ghost" data-a="steal" data-i="${i}">+ Mine</button>`}</div>`).join('')
    : `<div class="note">${isMine ? 'Nothing here yet. Search above to add movies.' : 'This list is empty.'}</div>`;

  $('#watchGrid').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    const m = movies[+b.dataset.i];
    if (b.dataset.a === 'suggest') {
      chosen = m;
      renderSuggest();
      $('#suggestHead').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (!myName()) { $('#watchErr').textContent = 'Add your name at the top first.'; return; }
    try {
      await api('/api/watchlist', { name: myName(), action: b.dataset.a === 'remove' ? 'remove' : 'add', movie: m });
      if (b.dataset.a === 'steal') b.textContent = 'Added';
      await load();
    } catch (e) { $('#watchErr').textContent = e.message; }
  }));
}

movieSearch($('#wq'), $('#wqResults'), async (m) => {
  $('#watchErr').textContent = '';
  try {
    await api('/api/watchlist', { name: myName(), action: 'add', movie: m });
    viewing = myKey();
    await load();
  } catch (e) { $('#watchErr').textContent = e.message; }
});

function renderPast() {
  const past = state.picks.slice(1);
  $('#pastCard').classList.toggle('hidden', !past.length);
  $('#past').innerHTML = past.map((p) => `<div class="row">${posterImg(p)}
    <div class="grow"><div class="t">${esc(label(p))}</div>
    <small>suggested by ${esc(p.by)}${p.theme ? ' · ' + esc(p.theme) : ''}</small></div>
    <small>${new Date(p.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</small></div>`).join('');
}

load();
setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
