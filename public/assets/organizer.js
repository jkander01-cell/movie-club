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
  syncDatesFromState();
  if (fillSettings) {
    $('#members').value = meta.members.join('\n');
    $('#theme').value = meta.theme || '';
  }

  $('#turnSel').innerHTML = meta.members.length
    ? meta.members.map((m, i) => `<option value="${i}" ${i === meta.turn ? 'selected' : ''}>${esc(m)}</option>`).join('')
    : '<option>Add members above first</option>';
  $('#turnSel').disabled = !meta.members.length;

  let s;
  const dl = state.deadline ? `<p class="note">${state.pastDeadline ? 'Voting closed' : 'Voting closes'} ${esc(new Date(state.deadline).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}.</p>` : '<p class="note">No watch dates set, so there\'s no deadline yet.</p>';
  const mode = meta.mode || 'vote';
  $('#modeSel').value = mode;
  $('#modeNote').textContent = `Random and recommendation months alternate on their own. After this month: ${mode === 'random' ? 'recommendation month' : mode === 'recommend' ? 'random draw' : (meta.altNext === 'recommend' ? 'recommendation month' : 'random draw')}.`;
    document.querySelectorAll('.vote-only').forEach((x) => x.classList.toggle('hidden', mode !== 'vote'));
  $('#redraw').classList.toggle('hidden', !(mode === 'random' && round));
  if (!meta.members.length) s = '<p class="note">Add your members above to get started.</p>';
  else if (mode === 'random') {
    s = round ? `<p>The hat drew <b>${esc(round.options[0].title)}</b> from ${esc(round.drawnFrom)}'s watchlist (drawn by ${esc(round.drawnBy)}).</p>`
      : '<p>Nothing drawn yet. Anyone can hit "Draw a movie" on the homepage.</p>';
  } else if (mode === 'recommend') {
    const recs = state.recs || [], ch = state.recChoices || [];
    s = `<p>${recs.reduce((t, r) => t + r.movies.length, 0)} recommendations from ${recs.length} ${recs.length === 1 ? 'person' : 'people'}.</p>`
      + (ch.length ? ch.map((c) => `<div class="note">${esc(c.name)} → ${esc(c.movie.title)} (from ${esc(c.fromName)})</div>`).join('') : '<p class="note">No one has picked a movie to watch yet.</p>')
      + `<p class="note">Still to pick: ${meta.members.filter((m) => !ch.some((c) => c.name.toLowerCase() === m.toLowerCase())).map(esc).join(', ') || 'nobody'}</p>`;
  } else if (!round) s = `<p><b>${esc(state.picker)}</b> hasn't chosen their options yet.</p>`;
  else {
    const hasDates = state.dates.length > 0;
    const waiting = meta.members.filter((m) => !(votes.some((v) => v.key === slug(m) && v.choice != null)
      && (!hasDates || state.dateVotes.some((v) => v.key === slug(m)))));
    s = `<p><b>${esc(round.picker)}</b>'s options:</p>` + round.options.map((m, i) => {
      const who = votes.filter((v) => v.choice === i).map((v) => v.name);
      return `<div class="row">${posterImg(m)}<div class="grow"><div class="t">${esc(label(m))}</div>
        <small>${who.length} vote${who.length === 1 ? '' : 's'}${who.length ? ': ' + who.map(esc).join(', ') : ''}</small>${m.why ? `<small>“${esc(m.why)}”</small>` : ''}</div></div>`;
    }).join('') + (hasDates ? '<p style="margin-bottom:4px"><b>Dates:</b></p>' + state.dates.map((d, i) => {
      const who = state.dateVotes.filter((v) => v.dates.includes(i)).map((v) => v.name);
      return `<div class="note">${esc(new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}: ${who.length} (${who.map(esc).join(', ') || 'no one'})</div>`;
    }).join('') : '') + `<p class="note">${waiting.length ? 'Still waiting on ' + waiting.map(esc).join(', ') : 'Everyone has voted.'}</p>`;
  }
  $('#status').innerHTML = dl + s;
  $('#finalize').disabled = mode === 'recommend' ? !(state.recChoices || []).length : !round;
  $('#finalize').textContent = mode === 'recommend' ? 'Lock in the month now' : 'Close voting now';

  $('#picks').innerHTML = state.picks.length
    ? state.picks.map((p) => `<div class="pick-edit">
        <div class="row">${posterImg(p)}
          <div class="grow"><div class="t">${esc(label(p))}</div><small>${esc(p.by)}'s pick${p.options?.length > 1 ? `, ${p.votes}/${p.totalVotes} votes` : ''}</small>
          <small>${p.date ? `Watch date: <b>${esc(new Date(p.date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</b>${p.date > state.now ? ' (upcoming)' : ''}` : 'No watch date'}</small></div>
          <button class="small ghost" data-del="${p.at}">Delete</button></div>
        <div class="inline">
          <input type="datetime-local" step="900" value="${esc(p.date || '')}" data-datefor="${p.at}">
          <button class="small ghost" data-savedate="${p.at}">Save date</button>
        </div>
        ${!p.date || p.date > state.now ? `<button class="small" data-watched="${p.at}">We already watched it</button>` : ''}
        <span class="note" data-msg="${p.at}"></span>
        ${p.mode === 'recommend' ? (p.assignments || []).map((a) => quizBlock(p, a.movie)).join('') : quizBlock(p)}
      </div>`).join('')
    : '<div class="note">No picks yet.</div>';
  const msg = (at, t) => { const m = document.querySelector(`[data-msg="${at}"]`); if (m) m.textContent = t; };
  const setDate = async (at, date) => {
    try { await admin('setPickDate', { at, date }); await load(); msg(at, 'Saved.'); }
    catch (e) { msg(at, e.message); }
  };
  $('#picks').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Delete this pick from the history? Its ratings stay hidden with it.')) return;
    await admin('deletePick', { at: b.dataset.del });
    load();
  }));
  $('#picks').querySelectorAll('[data-savedate]').forEach((b) => b.addEventListener('click', () => {
    const at = b.dataset.savedate;
    setDate(at, document.querySelector(`[data-datefor="${at}"]`).value);
  }));
  wireQuizBlocks();
  $('#picks').querySelectorAll('[data-watched]').forEach((b) => b.addEventListener('click', () => {
    const at = b.dataset.watched;
    const p = state.picks.find((x) => String(x.at) === at);
    // keep the time of day if there was one, else 7:30 PM; use today, or now if it's already later than that
    const time = p?.date ? p.date.slice(11, 16) : '19:30';
    let date = state.now.slice(0, 10) + 'T' + time;
    if (date > state.now) date = state.now;
    if (!confirm(`Mark ${p?.title || 'this movie'} as watched today? Everyone will get the "How was it?" card.`)) return;
    setDate(at, date);
  }));
}

$('#modeSel').addEventListener('change', (e) => run(async () => {
  const labels = { random: 'a random draw', recommend: 'a recommendation month', vote: "picker's choice" };
  if (state.round && !confirm(`Switch this month to ${labels[e.target.value]}? What's been picked or voted on so far this month is cleared.`)) {
    e.target.value = state.meta.mode; return;
  }
  await admin('setMode', { mode: e.target.value });
}));
$('#redraw').addEventListener('click', () => run(async () => {
  if (!confirm('Put the drawn movie back so someone can draw again?')) return;
  await admin('redraw');
}));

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
    <div class="title">${esc(pick.title)}</div><div class="note">${esc(pick.by)}'s pick, ${pick.votes}/${pick.totalVotes} votes${pick.tie ? ', tie broken at random' : ''}</div>${pick.date ? `<div class="when">📅 ${esc(new Date(pick.date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</div>` : ''}</div></div>`;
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

// ---------- quiz controls ----------
const quizOpen = new Set();
const quizEdit = {};   // pick at -> quiz being edited

function quizBlock(p, movie) {
  const qk = movie ? `${qk}:${movie.id}` : String(p.at);
  const q = state.quizzes?.[qk];
  const played = (q?.board || []).filter((b) => b.done).length;
  const status = !q ? 'Not written yet. It writes itself the first time someone opens it after the watch date.'
    : q.status === 'live' ? `Live, ${q.total} questions, ${played} played`
    : q.status === 'needsPlot' ? 'Needs a plot summary (Wikipedia didn\'t have enough). Paste one below.'
    : q.status === 'error' ? 'Last attempt failed. Try "Write quiz now".' : q.status;
  const ed = quizEdit[qk];
  return `<details class="lb quiz-admin" data-quiz="${qk}" ${quizOpen.has(qk) ? 'open' : ''}>
    <summary><span class="who">Quiz${movie ? `: ${esc(movie.title)}` : ''}</span><span class="note">${esc(status)}</span></summary>
    <div class="lb-body">
      <button class="small" data-qgen="${qk}">${q?.status === 'live' ? 'Rewrite quiz' : 'Write quiz now'}</button>
      <label>Paste a plot summary <span class="note">(only if Wikipedia's is missing or thin; 150+ words)</span></label>
      <textarea rows="4" data-qplot="${qk}" placeholder="What happens in the movie, start to finish…"></textarea>
      <button class="small ghost" data-qgenplot="${qk}">Write quiz from this summary</button>
      ${q?.status === 'live' ? `<div style="margin-top:10px">
        ${ed ? '' : `<button class="small ghost" data-qpreview="${qk}">Preview &amp; edit (spoilers! shows the answers)</button>`}
        ${played ? `<button class="small ghost" data-qreset="${qk}">Clear everyone's results</button>` : ''}
      </div>` : ''}
      ${ed ? quizEditor(p.at, ed) : ''}
      <div class="note" data-qmsg="${qk}"></div>
    </div></details>`;
}

function quizEditor(at, quiz) {
  const typeName = { mc: 'Multiple choice', tf: 'True or false', order: 'Scene order (enter in the right order)', cast: 'Casting call (from TMDB)' };
  return `<div class="q-editor">${quiz.questions.map((q, i) => {
    const type = q.type || 'mc';
    let body = '';
    if (type === 'tf') {
      body = `<div class="inline"><label style="margin:0"><input type="radio" name="qa-${at}-${i}" value="1" ${q.answer ? 'checked' : ''} style="width:auto"> True</label>
        <label style="margin:0"><input type="radio" name="qa-${at}-${i}" value="0" ${!q.answer ? 'checked' : ''} style="width:auto"> False</label></div>`;
    } else if (type === 'order') {
      body = q.events.map((e) => `<input class="qe-e" value="${esc(e)}">`).join('');
    } else {
      body = q.options.map((o, j) => `<div class="inline"><input type="radio" name="qa-${at}-${i}" value="${j}" ${q.answer === j ? 'checked' : ''} style="width:auto"><input class="qe-o" value="${esc(o)}" ${type === 'cast' ? 'readonly' : ''}></div>`).join('');
    }
    return `<div class="q-edit" data-qi="${i}" data-type="${type}">
      <div class="note">${i + 1}. ${typeName[type] || type}, ${q.kind === 'beyond' ? 'beyond the film' : 'plot'}${type === 'mc' || type === 'cast' ? ', tick the right answer' : ''}</div>
      <input class="qe-q" value="${esc(q.q)}">
      ${body}
      <input class="qe-x" value="${esc(q.explain || '')}" placeholder="Explanation (optional)">
      <button class="small ghost" data-qdel="${i}">Remove question</button>
    </div>`;
  }).join('')}
    ${quiz.deepCut ? `<div class="q-edit"><div class="note">Deep cut (open answer)</div>
      <input class="qe-dq" value="${esc(quiz.deepCut.q)}">
      <label class="note">Accepted answers, one per line</label>
      <textarea class="qe-da" rows="5">${esc(quiz.deepCut.answers.join('\n'))}</textarea></div>` : ''}
    <button data-qsave="${at}">Save quiz</button> <button class="ghost" data-qcancel="${at}">Cancel</button>
  </div>`;
}

function readEditor(at) {
  const box = document.querySelector(`[data-quiz="${at}"] .q-editor`);
  const quiz = quizEdit[at];
  const questions = [...box.querySelectorAll('[data-qi]')].map((el) => {
    const i = +el.dataset.qi;
    const orig = quiz.questions[i];
    const type = el.dataset.type;
    const checked = el.querySelector('input[type=radio]:checked');
    const base = { ...orig, q: el.querySelector('.qe-q').value, explain: el.querySelector('.qe-x').value };
    if (type === 'tf') return { ...base, answer: checked ? checked.value === '1' : orig.answer };
    if (type === 'order') return { ...base, events: [...el.querySelectorAll('.qe-e')].map((x) => x.value) };
    return { ...base, options: [...el.querySelectorAll('.qe-o')].map((x) => x.value), answer: checked ? +checked.value : orig.answer };
  });
  const dq = box.querySelector('.qe-dq');
  const deepCut = dq ? { q: dq.value, answers: box.querySelector('.qe-da').value.split('\n').map((x) => x.trim()).filter(Boolean), explain: quiz.deepCut?.explain || '' } : null;
  return { questions, deepCut };
}

function wireQuizBlocks() {
  const qmsg = (at, t) => { const m = document.querySelector(`[data-qmsg="${at}"]`); if (m) m.textContent = t; };
  document.querySelectorAll('[data-quiz]').forEach((d) => d.addEventListener('toggle', () => {
    if (d.open) quizOpen.add(d.dataset.quiz); else quizOpen.delete(d.dataset.quiz);
  }));
  const gen = async (at, plot) => {
    const q = state.quizzes?.[at];
    const played = (q?.board || []).filter((b) => b.done).length;
    if (played && !confirm(`${played} ${played === 1 ? 'person has' : 'people have'} already played. Rewriting clears their results. Continue?`)) return;
    qmsg(at, 'Writing the quiz… about 20 seconds.');
    try {
      const r = await admin('quizGenerate', { ...qargs(at), plot });
      if (played) await admin('quizResetPlays', { ...qargs(at) });
      delete quizEdit[at];
      await load();
      qmsg(at, r.ok ? 'Done. The quiz is live.' : (r.quiz?.message || 'That didn\'t work.'));
    } catch (e) { qmsg(at, e.message); }
  };
  document.querySelectorAll('[data-qgen]').forEach((b) => b.addEventListener('click', () => gen(b.dataset.qgen, '')));
  document.querySelectorAll('[data-qgenplot]').forEach((b) => b.addEventListener('click', () => {
    const at = b.dataset.qgenplot;
    const plot = document.querySelector(`[data-qplot="${at}"]`).value;
    if (plot.trim().split(/\s+/).length < 150) { qmsg(at, 'Paste at least 150 words so there is enough to ask about.'); return; }
    gen(at, plot);
  }));
  document.querySelectorAll('[data-qpreview]').forEach((b) => b.addEventListener('click', async () => {
    const at = b.dataset.qpreview;
    if (!confirm('This shows every question and answer. If you are playing too, you will spoil it for yourself. Show anyway?')) return;
    const r = await admin('quizGet', { ...qargs(at) });
    quizEdit[at] = r.quiz;
    load();
  }));
  document.querySelectorAll('[data-qdel]').forEach((b) => b.addEventListener('click', () => {
    const at = b.closest('[data-quiz]').dataset.quiz;
    const cur = readEditor(at);
    cur.questions.splice(+b.dataset.qdel, 1);
    quizEdit[at] = { ...quizEdit[at], ...cur };
    load();
  }));
  document.querySelectorAll('[data-qsave]').forEach((b) => b.addEventListener('click', async () => {
    const at = b.dataset.qsave;
    const q = state.quizzes?.[at];
    const played = (q?.board || []).filter((x) => x.done).length;
    if (played && !confirm(`Saving changes clears the results of the ${played} ${played === 1 ? 'person' : 'people'} who already played. Continue?`)) return;
    try {
      await admin('quizSave', { ...qargs(at), ...readEditor(at) });
      if (played) await admin('quizResetPlays', { ...qargs(at) });
      delete quizEdit[at];
      await load();
      qmsg(at, 'Saved.');
    } catch (e) { qmsg(at, e.message); }
  }));
  document.querySelectorAll('[data-qcancel]').forEach((b) => b.addEventListener('click', () => { delete quizEdit[b.dataset.qcancel]; load(); }));
  document.querySelectorAll('[data-qreset]').forEach((b) => b.addEventListener('click', async () => {
    const at = b.dataset.qreset;
    if (!confirm('Clear everyone\'s quiz results for this movie so they can play again?')) return;
    await admin('quizResetPlays', { ...qargs(at) });
    load();
  }));
}

// ---------- watch dates ----------
let chosenDates = [];          // 'YYYY-MM-DDTHH:MM'
let datesDirty = false;
const pad = (n) => String(n).padStart(2, '0');
const localStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmt = (d, opts = {}) => new Date(d).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...opts });
const SLOTS = { 5: [20, 0], 6: [19, 30], 0: [18, 0] };   // Fri 8 PM, Sat 7:30 PM, Sun 6 PM
const MIN_LEAD_DAYS = 8;                                  // leave a full week to vote, plus a day to pick

function deadlineOf(dates) {
  if (!dates.length) return '';
  const d = new Date([...dates].sort()[0].slice(0, 10) + 'T00:00');
  d.setDate(d.getDate() - 7);
  return localStr(d).slice(0, 10) + 'T23:59';
}

// Skip the big holidays: New Year's Eve and Day, July 4, Christmas Eve and Day, Thanksgiving weekend
function isHoliday(d) {
  const md = `${d.getMonth() + 1}-${d.getDate()}`;
  if (['1-1', '7-4', '12-24', '12-25', '12-31'].includes(md)) return true;
  if (d.getMonth() === 10) { // November: Thanksgiving is the 4th Thursday; skip Fri to Sun after it
    const first = new Date(d.getFullYear(), 10, 1).getDay();
    const thanksgiving = 1 + ((4 - first + 7) % 7) + 21;
    if (d.getDate() > thanksgiving && d.getDate() <= thanksgiving + 3) return true;
  }
  return false;
}

// Weekend evenings in the chosen month that still leave a week to vote
function suggestions(month) {
  const [y, m] = month.split('-').map(Number);
  const earliest = new Date(); earliest.setDate(earliest.getDate() + MIN_LEAD_DAYS);
  const out = [];
  for (let day = 1; day <= 31; day++) {
    const d = new Date(y, m - 1, day);
    if (d.getMonth() !== m - 1) break;
    const slot = SLOTS[d.getDay()];
    if (!slot || isHoliday(d)) continue;
    d.setHours(slot[0], slot[1], 0, 0);
    if (d < earliest) continue;
    out.push(localStr(d));
  }
  return out;
}

// One Friday, one Saturday, one Sunday, spread over different weekends
function autoPick(list) {
  if (list.length <= 3) return list;
  const byDay = (n) => list.filter((d) => new Date(d).getDay() === n);
  const weeks = [...new Set(list.map((d) => Math.floor((new Date(d).getDate() - 1) / 7)))];
  const want = [[6, weeks[0]], [5, weeks[Math.floor(weeks.length / 2)]], [0, weeks[weeks.length - 1]]];
  const picked = [];
  for (const [dow, wk] of want) {
    const c = byDay(dow);
    const hit = c.find((d) => Math.floor((new Date(d).getDate() - 1) / 7) === wk && !picked.includes(d)) || c.find((d) => !picked.includes(d));
    if (hit) picked.push(hit);
  }
  for (const d of list) if (picked.length < 3 && !picked.includes(d)) picked.push(d);
  return picked.sort();
}

function defaultMonth() {
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const pickedThisMonth = (state?.picks || []).some((p) => p.date && p.date.startsWith(thisMonth));
  if (!pickedThisMonth && suggestions(thisMonth).length >= 2) return thisMonth;
  const n = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${n.getFullYear()}-${pad(n.getMonth() + 1)}`;
}

function renderDates() {
  const month = $('#monthSel').value;
  const list = month ? suggestions(month) : [];
  $('#suggest').innerHTML = list.length
    ? list.map((d) => `<button class="chip ${chosenDates.includes(d) ? 'on' : ''}" data-sd="${d}">${esc(fmt(d))}</button>`).join('')
    : '<span class="note">No weekend evenings left in this month with a week to vote. Try the next month or add your own.</span>';
  $('#suggest').querySelectorAll('[data-sd]').forEach((b) => b.addEventListener('click', () => {
    const d = b.dataset.sd;
    if (chosenDates.includes(d)) chosenDates = chosenDates.filter((x) => x !== d);
    else if (chosenDates.length < 3) chosenDates = [...chosenDates, d].sort();
    datesDirty = true; renderDates();
  }));
  $('#chosenDates').innerHTML = chosenDates.length
    ? chosenDates.map((d, i) => `<div class="row"><div class="grow t">${esc(fmt(d))}</div><button class="small ghost" data-rmd="${i}">Remove</button></div>`).join('')
    : '<p class="note">No dates chosen yet.</p>';
  $('#chosenDates').querySelectorAll('[data-rmd]').forEach((b) => b.addEventListener('click', () => {
    chosenDates.splice(+b.dataset.rmd, 1); datesDirty = true; renderDates();
  }));
  const dl = deadlineOf(chosenDates);
  $('#deadlinePreview').innerHTML = dl ? `Voting will close <b>${esc(fmt(dl))}</b>.${new Date(dl) < new Date() ? ' <span class="err">That\'s already passed. Pick later dates.</span>' : ''}` : '';
  $('#autoPick').disabled = !list.length;
}

$('#monthSel').addEventListener('change', renderDates);
$('#autoPick').addEventListener('click', () => {
  chosenDates = autoPick(suggestions($('#monthSel').value)); datesDirty = true; renderDates();
});
$('#addCustom').addEventListener('click', () => {
  const v = $('#customDate').value;
  if (!v || chosenDates.includes(v) || chosenDates.length >= 3) return;
  chosenDates = [...chosenDates, v].sort(); datesDirty = true; $('#customDate').value = ''; renderDates();
});
$('#saveDates').addEventListener('click', async () => {
  const msg = $('#datesSaved');
  if (state?.dateVotes?.length && !confirm('Changing the dates clears the date votes so far. Continue?')) return;
  try {
    const r = await admin('setDates', { dates: chosenDates });
    chosenDates = r.dates; datesDirty = false;
    msg.textContent = r.dates.length ? 'Saved.' : 'Dates cleared.';
    setTimeout(() => { msg.textContent = ''; }, 2000);
    await load();
  } catch (e) { msg.textContent = e.message; }
});

function syncDatesFromState() {
  if (datesDirty) return;
  chosenDates = [...(state.dates || [])];
  if (!$('#monthSel').value) $('#monthSel').value = chosenDates.length ? chosenDates[0].slice(0, 7) : defaultMonth();
  renderDates();
}

// collapsible sections, same as the homepage
(function makePanels() {
  let prefs = {};
  try { prefs = JSON.parse(localStorage.getItem('mdm_org_panels') || '{}'); } catch { prefs = {}; }
  const openByDefault = ['Watch dates', 'This month'];
  document.querySelectorAll('#panel > section.card').forEach((sec) => {
    const h2 = sec.querySelector(':scope > h2');
    if (!h2) return;
    const title = h2.textContent;
    const pn = document.createElement('div');
    pn.className = 'panel';
    sec.classList.remove('card');
    sec.parentNode.insertBefore(pn, sec);
    pn.appendChild(sec);
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'panel-head';
    head.innerHTML = `<span class="panel-title"></span><span class="panel-sum"></span><span class="chev" aria-hidden="true"></span>`;
    head.querySelector('.panel-title').textContent = title;
    pn.prepend(head);
    const set = (open, save) => {
      pn.classList.toggle('open', open);
      head.setAttribute('aria-expanded', String(open));
      if (save) { prefs[title] = open; try { localStorage.setItem('mdm_org_panels', JSON.stringify(prefs)); } catch { /* ignore */ } }
    };
    set(title in prefs ? prefs[title] : openByDefault.includes(title), false);
    head.addEventListener('click', () => set(!pn.classList.contains('open'), true));
  });
})();

if (pass) unlock(pass);
