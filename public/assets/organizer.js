import { $, esc, api, posterImg, label, announcement } from './common.js';

let pass = '';
try { pass = sessionStorage.getItem('mdm_pass') || ''; } catch { /* ignore */ }
let state = null;

const admin = (action, extra = {}) => api('/api/admin', { passcode: pass, action, ...extra });
const slug = (n) => String(n || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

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
  const { meta, round, votes } = state;
  if (fillSettings) {
    $('#members').value = meta.members.join('\n');
    $('#theme').value = meta.theme || '';
  }

  $('#turnSel').innerHTML = meta.members.length
    ? meta.members.map((m, i) => `<option value="${i}" ${i === meta.turn ? 'selected' : ''}>${esc(m)}</option>`).join('')
    : '<option>Add members above first</option>';
  $('#turnSel').disabled = !meta.members.length;

  let s;
  if (!meta.members.length) s = '<p class="note">Add your members above to get started.</p>';
  else if (!round) s = `<p><b>${esc(state.picker)}</b> hasn't chosen their options yet.</p>`;
  else {
    const hasDates = (round.dates || []).length > 0;
    const done = (v) => v && v.choice != null && (!hasDates || Array.isArray(v.dates));
    const waiting = meta.members.filter((m) => !done(votes.find((v) => v.key === slug(m))));
    s = `<p><b>${esc(round.picker)}</b>'s options:</p>` + round.options.map((m, i) => {
      const who = votes.filter((v) => v.choice === i).map((v) => v.name);
      return `<div class="row">${posterImg(m)}<div class="grow"><div class="t">${esc(label(m))}</div>
        <small>${who.length} vote${who.length === 1 ? '' : 's'}${who.length ? ': ' + who.map(esc).join(', ') : ''}</small>${m.why ? `<small>“${esc(m.why)}”</small>` : ''}</div></div>`;
    }).join('') + (hasDates ? '<p style="margin-bottom:4px"><b>Dates:</b></p>' + round.dates.map((d, i) => {
      const who = votes.filter((v) => (v.dates || []).includes(i)).map((v) => v.name);
      return `<div class="note">${esc(new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}: ${who.length} (${who.map(esc).join(', ') || 'no one'})</div>`;
    }).join('') : '') + `<p class="note">${waiting.length ? 'Still waiting on ' + waiting.map(esc).join(', ') : 'Everyone has voted.'}</p>`;
  }
  $('#status').innerHTML = s;
  $('#finalize').disabled = !round;

  $('#picks').innerHTML = state.picks.length
    ? state.picks.map((p) => `<div class="row">${posterImg(p)}
        <div class="grow"><div class="t">${esc(label(p))}</div><small>${esc(p.by)}'s pick · ${new Date(p.at).toLocaleDateString()}${p.options?.length > 1 ? ` · ${p.votes}/${p.totalVotes} votes` : ''}</small></div>
        <button class="small ghost" data-at="${p.at}">Delete</button></div>`).join('')
    : '<div class="note">No picks yet.</div>';
  $('#picks').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Delete this pick from the history?')) return;
    await admin('deletePick', { at: b.dataset.at });
    load();
  }));
}

const run = async (fn) => {
  $('#monthErr').textContent = '';
  try { await fn(); await load(); } catch (e) { $('#monthErr').textContent = e.message; }
};

$('#saveSettings').addEventListener('click', async () => {
  try {
    await admin('settings', { theme: $('#theme').value, members: $('#members').value.split('\n') });
    $('#saved').textContent = 'Saved.';
    setTimeout(() => { $('#saved').textContent = ''; }, 2000);
    await load(true);
  } catch (e) { $('#saved').textContent = e.message; }
});

$('#turnSel').addEventListener('change', (e) => run(async () => {
  if (state.round && !confirm('Changing whose turn it is clears this month\'s options and votes. Continue?')) {
    e.target.value = state.meta.turn;
    return;
  }
  await admin('setTurn', { index: +e.target.value });
}));

$('#skip').addEventListener('click', () => run(async () => {
  if (!confirm(`Skip ${state.picker}'s turn? Their options and votes will be cleared.`)) return;
  await admin('skip');
}));

$('#resetRound').addEventListener('click', () => run(async () => {
  if (!confirm('Clear this month\'s options and votes?')) return;
  await admin('resetRound');
}));

$('#finalize').addEventListener('click', () => run(async () => {
  if (!confirm('Close voting now and lock in the leader?')) return;
  const { pick } = await admin('finalize');
  $('#result').innerHTML = `<div class="pick" style="margin-top:14px">${posterImg(pick, 'poster big', 'w342')}<div>
    <div class="title">${esc(pick.title)}</div><div class="note">${esc(pick.by)}'s pick · ${pick.votes}/${pick.totalVotes} votes${pick.tie ? ' · tie broken at random' : ''}</div>${pick.date ? `<div class="when">📅 ${esc(new Date(pick.date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</div>` : ''}</div></div>`;
  const msg = announcement(pick);
  $('#sms').href = 'sms:?&body=' + encodeURIComponent(msg);
  $('#mail').href = 'mailto:?subject=' + encodeURIComponent('Movie club pick: ' + pick.title) + '&body=' + encodeURIComponent(msg);
  $('#copy').onclick = async (ev) => {
    try { await navigator.clipboard.writeText(msg); ev.target.textContent = 'Copied!'; }
    catch { prompt('Copy this:', msg); }
  };
  $('#announce').classList.remove('hidden');
}));

$('#eraseAll').addEventListener('click', () => run(async () => {
  if (!confirm('Erase every pick, vote, watchlist and Letterboxd link? This can\'t be undone.')) return;
  if (!confirm('Last check: erase everything?')) return;
  await admin('eraseAll');
  $('#result').innerHTML = '';
  $('#announce').classList.add('hidden');
}));

if (pass) unlock(pass);
