import { $, esc, api, posterImg, label, announcement } from './common.js';

let pass = '';
try { pass = sessionStorage.getItem('mdm_pass') || ''; } catch { /* ignore */ }
let state = null;

const admin = (action, extra = {}) => api('/api/admin', { passcode: pass, action, ...extra });

async function unlock(p) {
  pass = p;
  try {
    await admin('check');
    try { sessionStorage.setItem('mdm_pass', p); } catch { /* ignore */ }
    $('#lock').classList.add('hidden');
    $('#panel').classList.remove('hidden');
    await load(true);
  } catch (e) {
    pass = '';
    $('#lockErr').textContent = e.message;
  }
}

$('#lockForm').addEventListener('submit', (e) => {
  e.preventDefault();
  $('#lockErr').textContent = '';
  unlock($('#pass').value);
});

$('#logout').addEventListener('click', (e) => {
  e.preventDefault();
  try { sessionStorage.removeItem('mdm_pass'); } catch { /* ignore */ }
  location.reload();
});

async function load(fillSettings) {
  state = await api('/api/state');
  if (fillSettings) {
    $('#theme').value = state.meta.theme || '';
    $('#size').value = state.meta.size || 6;
  }
  const live = state.suggestions.filter((s) => !s.picked);
  const size = state.meta.size || 6;
  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = state.picks.filter((p) => new Date(p.at).toISOString().slice(0, 7) === month).length;
  $('#drawInfo').textContent = `${live.length} in the hat · ${Math.max(0, size - live.length)} member(s) still to suggest · ${thisMonth} of 2 drawn this month`;
  $('#draw').disabled = !live.length;

  $('#pool').innerHTML = state.suggestions.length
    ? state.suggestions.map((s) => `<div class="row ${s.picked ? 'done' : ''}">${posterImg(s.movie)}
        <div class="grow"><div class="t">${esc(label(s.movie))}</div><small>${esc(s.name)}${s.picked ? ' · picked' : ''}</small></div>
        <button class="small ghost" data-key="${esc(s.key)}">Remove</button></div>`).join('')
    : '<div class="note">Empty.</div>';
  $('#pool').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Remove this suggestion?')) return;
    await admin('remove', { key: b.dataset.key });
    load();
  }));

  $('#picks').innerHTML = state.picks.length
    ? state.picks.map((p) => `<div class="row">${posterImg(p)}
        <div class="grow"><div class="t">${esc(label(p))}</div><small>${esc(p.by)} · ${new Date(p.at).toLocaleDateString()}${p.theme ? ' · ' + esc(p.theme) : ''}</small></div>
        <button class="small ghost" data-at="${p.at}">Delete</button></div>`).join('')
    : '<div class="note">No picks yet.</div>';
  $('#picks').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Delete this pick from the history?')) return;
    await admin('deletePick', { at: b.dataset.at });
    load();
  }));
}

$('#saveSettings').addEventListener('click', async () => {
  try {
    await admin('settings', { theme: $('#theme').value, size: $('#size').value });
    $('#saved').textContent = 'Saved.';
    setTimeout(() => { $('#saved').textContent = ''; }, 2000);
  } catch (e) { $('#saved').textContent = e.message; }
});

$('#draw').addEventListener('click', async () => {
  $('#drawErr').textContent = '';
  $('#announce').classList.add('hidden');
  $('#draw').disabled = true;
  try {
    const { pick, pool } = await admin('draw');
    // little slot-machine reveal
    const reveal = $('#reveal');
    const end = Date.now() + 1800;
    await new Promise((done) => {
      const tick = () => {
        reveal.innerHTML = `<div class="title spin">${esc(pool[Math.floor(Math.random() * pool.length)])}</div>`;
        if (Date.now() < end) setTimeout(tick, 110); else done();
      };
      tick();
    });
    reveal.innerHTML = `${posterImg(pick, 'poster big', 'w342')}<div><div class="title">${esc(pick.title)}</div>
      <div class="note">suggested by ${esc(pick.by)}</div>${pick.theme ? `<div class="tag">Theme: ${esc(pick.theme)}</div>` : ''}</div>`;
    const msg = announcement(pick);
    $('#sms').href = 'sms:?&body=' + encodeURIComponent(msg);
    $('#mail').href = 'mailto:?subject=' + encodeURIComponent('Movie club pick: ' + pick.title) + '&body=' + encodeURIComponent(msg);
    $('#copy').onclick = async (e) => {
      try { await navigator.clipboard.writeText(msg); e.target.textContent = 'Copied!'; }
      catch { prompt('Copy this:', msg); }
    };
    $('#announce').classList.remove('hidden');
    await load();
  } catch (e) {
    $('#drawErr').textContent = e.message;
    $('#draw').disabled = false;
  }
});

$('#clear').addEventListener('click', async () => {
  if (!confirm('Empty the hat and start a new round? This removes every suggestion.')) return;
  await admin('clear');
  load();
});

if (pass) unlock(pass);
