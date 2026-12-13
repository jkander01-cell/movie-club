// POST /api/admin — organizer actions. Every request needs { passcode }.
// actions: check | settings { theme, size } | draw | remove { key } | clear | deletePick { at }
import {
  K, redis, pipeline, hashEntries, parseMeta, body, send, fail, passcodeOk, randomIndex,
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  const b = body(req);
  if (!process.env.ADMIN_PASSCODE) return send(res, 500, { error: 'ADMIN_PASSCODE is not set in Vercel.' });
  if (!passcodeOk(b.passcode)) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return send(res, 401, { error: 'Wrong passcode.' });
  }

  try {
    switch (b.action) {
      case 'check':
        return send(res, 200, { ok: true });

      case 'settings': {
        const meta = parseMeta(await redis('GET', K.meta));
        if (typeof b.theme === 'string') meta.theme = b.theme.trim().slice(0, 120);
        if (b.size !== undefined) meta.size = Math.min(50, Math.max(2, Number(b.size) || 6));
        await redis('SET', K.meta, JSON.stringify(meta));
        return send(res, 200, { ok: true, meta });
      }

      case 'draw': {
        const [sugs, metaRaw] = await pipeline([['HGETALL', K.suggestions], ['GET', K.meta]]);
        const pool = hashEntries(sugs).filter(([, s]) => !s.picked);
        if (!pool.length) return send(res, 400, { error: 'Nothing left in the pool to draw.' });
        const [key, win] = pool[randomIndex(pool.length)];
        const meta = parseMeta(metaRaw);
        const pick = { ...win.movie, by: win.name, note: win.note || '', theme: meta.theme || '', at: Date.now() };
        win.picked = true;
        await pipeline([
          ['LPUSH', K.picks, JSON.stringify(pick)],
          ['HSET', K.suggestions, key, JSON.stringify(win)],
        ]);
        return send(res, 200, { ok: true, pick, pool: pool.map(([, s]) => s.movie.title) });
      }

      case 'remove':
        await redis('HDEL', K.suggestions, String(b.key || ''));
        return send(res, 200, { ok: true });

      case 'clear':
        await redis('DEL', K.suggestions);
        return send(res, 200, { ok: true });

      case 'deletePick': {
        const list = await redis('LRANGE', K.picks, '0', '-1');
        const hit = (list || []).find((p) => { try { return JSON.parse(p).at === Number(b.at); } catch { return false; } });
        if (hit) await redis('LREM', K.picks, '1', hit);
        return send(res, 200, { ok: true });
      }

      default:
        return send(res, 400, { error: 'Unknown action.' });
    }
  } catch (e) { fail(res, e); }
}
