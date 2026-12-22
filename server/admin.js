// POST /api/admin — organizer actions. Every request needs { passcode }.
// actions:
//   check
//   settings { theme, members: [names in turn order] }
//   setTurn  { index }      jump the turn to someone
//   skip                    pass the turn without picking a movie
//   finalize                close voting now and record the winner
//   setDates { dates }      set up to 3 watch dates for this month (resets date votes)
//   resetRound              wipe this month's options and votes
//   eraseAll                wipe picks, votes, ratings, watchlists, Letterboxd links, BAM plans (keeps members)
//   deletePick { at }       remove a movie from the history
//   setPickDate { at, date } change when a past pick was (or will be) watched; date '' clears it
import {
  K, redis, pipeline, parseMeta, parseDates, finalize, body, send, fail, passcodeOk, cleanName, slug, nowLocal,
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
    const meta = parseMeta(await redis('GET', K.meta));
    const save = () => redis('SET', K.meta, JSON.stringify(meta));

    switch (b.action) {
      case 'check':
        return send(res, 200, { ok: true });

      case 'settings': {
        if (typeof b.theme === 'string') meta.theme = b.theme.trim().slice(0, 120);
        if (Array.isArray(b.members)) {
          const current = meta.members[meta.turn];
          const seen = new Set();
          meta.members = b.members.map(cleanName).filter((n) => {
            const k = slug(n);
            if (!k || seen.has(k)) return false;
            seen.add(k);
            return true;
          }).slice(0, 30);
          // keep the turn with the same person if they're still on the list
          const idx = meta.members.findIndex((m) => slug(m) === slug(current));
          meta.turn = idx >= 0 ? idx : 0;
        }
        await save();
        return send(res, 200, { ok: true, meta: parseMeta(JSON.stringify(meta)) });
      }

      case 'setTurn':
        if (!meta.members.length) return send(res, 400, { error: 'Add members first.' });
        meta.turn = Math.max(0, Math.min(meta.members.length - 1, Number(b.index) || 0));
        await pipeline([['SET', K.meta, JSON.stringify(meta)], ['DEL', K.round], ['DEL', K.votes]]);
        return send(res, 200, { ok: true });

      case 'skip':
        if (!meta.members.length) return send(res, 400, { error: 'Add members first.' });
        meta.turn = (meta.turn + 1) % meta.members.length;
        await pipeline([['SET', K.meta, JSON.stringify(meta)], ['DEL', K.round], ['DEL', K.votes]]);
        return send(res, 200, { ok: true });

      case 'finalize': {
        const pick = await finalize();
        if (!pick) return send(res, 409, { error: 'Voting is already being closed. Refresh in a moment.' });
        return send(res, 200, { ok: true, pick });
      }

      case 'setDates': {
        const now = nowLocal();
        const dates = [...new Set((Array.isArray(b.dates) ? b.dates : [])
          .map((d) => String(d || '').trim().slice(0, 16))
          .filter((d) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d) && d > now))].sort().slice(0, 3);
        const old = parseDates(await redis('GET', K.dates));
        const cmds = [dates.length ? ['SET', K.dates, JSON.stringify({ dates, setAt: Date.now() })] : ['DEL', K.dates]];
        if (JSON.stringify(old) !== JSON.stringify(dates)) cmds.push(['DEL', K.dateVotes]);
        await pipeline(cmds);
        return send(res, 200, { ok: true, dates });
      }

      case 'eraseAll':
        // keeps members, turn order and theme; wipes everything people have added
        meta.turn = 0;
        await pipeline([
          ['SET', K.meta, JSON.stringify(meta)],
          ['DEL', K.round], ['DEL', K.votes], ['DEL', K.picks], ['DEL', K.watch], ['DEL', K.letterboxd],
          ['DEL', K.dates], ['DEL', K.dateVotes], ['DEL', K.reviews], ['DEL', K.outings],
        ]);
        return send(res, 200, { ok: true });

      case 'resetRound':
        await pipeline([['DEL', K.round], ['DEL', K.votes]]);
        return send(res, 200, { ok: true });

      case 'setPickDate': {
        const date = String(b.date || '').trim().slice(0, 16);
        if (date && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date)) return send(res, 400, { error: 'Bad date.' });
        const list = await redis('LRANGE', K.picks, '0', '-1');
        const i = (list || []).findIndex((p) => { try { return JSON.parse(p).at === Number(b.at); } catch { return false; } });
        if (i < 0) return send(res, 404, { error: 'That pick is not in the history.' });
        const pick = JSON.parse(list[i]);
        pick.date = date;
        await redis('LSET', K.picks, String(i), JSON.stringify(pick));
        return send(res, 200, { ok: true, pick });
      }

      case 'deletePick': {
        const list = await redis('LRANGE', K.picks, '0', '-1');
        const hit = (list || []).find((p) => { try { return JSON.parse(p).at === Number(b.at); } catch { return false; } });
        if (hit) await redis('LREM', K.picks, '1', hit);
        return send(res, 200, { ok: true });
      }

      default:
        return send(res, 400, { error: 'Unknown action.' });
    }
  } catch (e) {
    if (/no options/i.test(e.message)) return send(res, 400, { error: e.message });
    fail(res, e);
  }
}
