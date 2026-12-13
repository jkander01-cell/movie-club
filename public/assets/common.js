// Small helpers shared by both pages.
export const $ = (s, root = document) => root.querySelector(s);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export const posterUrl = (p, size = 'w185') => (p ? `https://image.tmdb.org/t/p/${size}${p}` : '');

export function posterImg(movie, cls = 'poster', size) {
  const src = posterUrl(movie?.poster, size);
  return src
    ? `<img class="${cls}" src="${src}" alt="" loading="lazy">`
    : `<div class="${cls}"></div>`;
}

export const label = (m) => (m ? `${m.title}${m.year ? ` (${m.year})` : ''}` : '');

export async function api(path, data) {
  const opts = data
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
    : {};
  const r = await fetch(path, opts);
  let j = {};
  try { j = await r.json(); } catch { /* no body */ }
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

export const store = {
  get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// Wire a TMDB search box. onPick(movie) is called with { id, title, year, poster }.
export function movieSearch(input, resultsEl, onPick) {
  let timer, last = '';
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { resultsEl.innerHTML = ''; return; }
    timer = setTimeout(async () => {
      last = q;
      try {
        const { results } = await api('/api/search?q=' + encodeURIComponent(q));
        if (q !== last) return;
        resultsEl.innerHTML = results.length
          ? results.map((m, i) => `<button type="button" data-i="${i}">${posterImg(m)}<span>${esc(label(m))}</span></button>`).join('')
          : '<div class="note" style="padding:10px">No matches.</div>';
        resultsEl.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
          onPick(results[+b.dataset.i]);
          resultsEl.innerHTML = '';
          input.value = '';
        }));
      } catch (e) {
        resultsEl.innerHTML = `<div class="err" style="padding:10px">${esc(e.message)}</div>`;
      }
    }, 300);
  });
}

export function announcement(pick) {
  return `🎬 our cool ass movie club is watching "${label(pick)}" (${pick.by}'s pick).`
    + (pick.date ? `\nWhen: ${new Date(pick.date).toLocaleString(undefined, { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '')
    + (pick.theme ? `\nTheme: ${pick.theme}` : '')
    + `\nLet's find a time to watch it! https://majordudemedia.com`;
}
