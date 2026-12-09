/**
 * An independent scorer for the judge playtest, written from the rules in
 * docs/usability/judge-playtest/README.md (Scoring), not from src/golf/ui/playtest.ts.
 * The facilitator run scores each record with it and checks that what the game's
 * Playtest summary shows on screen agrees, row by row. tests/golf-facilitator-score.test.ts
 * also checks the two against each other on randomly generated records.
 *
 * It also reads the observation sheet, so the run can fill it in from the summary alone.
 */

const MOVE = 0.3;
const SLACK = 1e-6;

/** The approved rules, applied to one record's entries. Returns one result per house, in order of first appearance. */
export function score(entries) {
  const byHouse = new Map();
  const house = (id) => {
    if (!byHouse.has(id)) {
      byHouse.set(id, {
        house: id, attempts: 0, leanAnswers: 0, noDirection: 0, noNextAim: 0, eligible: 0, followed: 0,
        followedRead: 0, followedImproved: 0, eligibleRead: 0, eligibleImproved: 0,
        next: { R: 0, U: 0, S: 0, A: 0, none: 0 }, asks: [], corner: [], attemptsSeen: new Map(),
      });
    }
    return byHouse.get(id);
  };

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.house) continue;
    const h = house(e.house);
    const key = e.attempt;
    if (e.type === 'start') {
      h.attempts += 1;
      if (!h.attemptsSeen.has(key)) h.attemptsSeen.set(key, { attempt: key, state: 'in progress', shots: 0, roof: 0 });
    } else if (e.type === 'shot') {
      h.asks.push(e.asks);
      const a = h.attemptsSeen.get(key);
      if (a && a.state === 'in progress') { a.shots = e.shot; a.roof = Array.isArray(e.roof) ? e.roof[1] : a.roof; }
    } else if (e.type === 'end' || e.type === 'leave') {
      const state = e.type === 'leave' ? 'left' : e.cleared ? 'cleared' : 'not cleared';
      h.attemptsSeen.set(key, { attempt: key, state, shots: e.shots, roof: e.roof });
    }
    if (e.type !== 'answer' || !('leanSaid' in e)) continue;

    // Rule: a lean answer is one whose words carry a lean (leanSaid), or under plain would (leanWould).
    const carries = 'leanWould' in e ? e.leanWould : e.leanSaid;
    if (!carries || !e.lean) continue;
    h.leanAnswers += 1;
    const L = e.lean;
    const reach = e.reach !== false;

    // What follows on the same attempt, up to its end.
    const later = [];
    for (let j = i + 1; j < entries.length; j++) {
      const x = entries[j];
      if (x.house !== e.house || x.attempt !== e.attempt) break;
      if (x.type === 'start' || x.type === 'end' || x.type === 'leave') break;
      later.push(x);
    }
    let nextAim = null;
    for (const x of later) if ((x.type === 'ask' && x.aim) || x.type === 'shot') { nextAim = x; break; }
    // Rule 3: the next reading is an answer before the next shot.
    let nextRead = null;
    for (const x of later) {
      if (x.type === 'shot') break;
      if (x.type === 'answer' && 'read' in x) { nextRead = x; break; }
    }

    // Rule 2: any change in the aim is a re-aim.
    const to = nextAim ? nextAim.aim : null;
    const from = e.aim;
    const sameAim = to && from && to.length === from.length && to.every((v, k) => v === from[k]);
    let action;
    if (!nextAim || !to) action = 'none';
    else if (!sameAim) action = 'R';
    else if (nextAim.pull !== e.pull) action = 'U';
    else if (nextAim.type === 'shot') action = 'S';
    else action = 'A';
    h.next[action] += 1;

    // Rule 4: toward a corner is side to side only, whatever height the words named.
    if (L.corner) {
      const nl = nextRead ? nextRead.lean : null;
      const atCorner = !!nl && nl.corner === L.corner && nl.across === 0;
      h.corner.push({
        t: e.t, attempt: e.attempt,
        toward: to && L.across ? (to[0] - from[0]) * L.across >= MOVE - SLACK : null,
        reached: nextRead ? atCorner : null,
        stillHigh: atCorner && nl.up === -1,
        stillLow: atCorner && nl.up === 1,
      });
    }

    // Rule 1: an answer that names no direction ("You are close.") is left out of the 70%.
    const names = !!L.wall || L.across !== 0 || (reach && L.up !== 0);
    if (!names) { h.noDirection += 1; continue; }
    if (!nextAim || !to) { h.noNextAim += 1; continue; }
    h.eligible += 1;

    let followed;
    if (L.wall) followed = nextAim.face === L.wall;
    else {
      const alongSide = !L.corner && (L.on === 'left' || L.on === 'right');
      // Along a side wall "further back" is toward smaller z.
      const across = alongSide ? from[2] - to[2] : to[0] - from[0];
      followed = (!L.across || across * L.across >= MOVE - SLACK) && (!reach || !L.up || (to[1] - from[1]) * L.up >= MOVE - SLACK);
    }
    const roofOf = (x) => (x.read && typeof x.read.roof === 'number' ? x.read.roof : 0);
    const better = !!nextRead && (roofOf(nextRead) > roofOf(e) || /I would not change it\.$/.test(String(nextRead.said)));
    if (nextRead) { h.eligibleRead += 1; if (better) h.eligibleImproved += 1; }
    if (followed) {
      h.followed += 1;
      if (nextRead) { h.followedRead += 1; if (better) h.followedImproved += 1; }
    }
  }

  return [...byHouse.values()].map((h) => {
    const sorted = [...h.asks].sort((a, b) => a - b);
    const n = sorted.length;
    const median = n === 0 ? null : n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    const { asks, attemptsSeen, ...rest } = h;
    return { ...rest, asksPerShot: median, shots: n, results: [...attemptsSeen.values()] };
  });
}

/** What a facilitator should read on the summary for a scored house: row label to text, in screen order. */
export function expectedRows(h) {
  const of = (n, d) => (d ? `${n} of ${d} (${Math.round((100 * n) / d)}%)` : '0 of 0');
  const attempt = (r) => `${r.attempt}: ${r.state}, ${r.shots} shot${r.shots === 1 ? '' : 's'}, ${r.roof} roof down`;
  return [
    ['Lean answers followed by an aim', String(h.eligible)],
    ['Aim moved the way it said', of(h.followed, h.eligible)],
    ['Of those, next reading better', of(h.followedImproved, h.followedRead)],
    ['All followed by an aim, next reading better', of(h.eligibleImproved, h.eligibleRead)],
    ['No aim after it (behaviour only)', String(h.noNextAim)],
    ['Named no direction (not scored)', String(h.noDirection)],
    ['Next action R / U / S / A / none', `${h.next.R} / ${h.next.U} / ${h.next.S} / ${h.next.A} / ${h.next.none}`],
    ['Asks per shot (median)', h.asksPerShot === null ? 'no shots' : String(h.asksPerShot)],
    ['Corner answers', String(h.corner.length)],
    ['Attempts', h.results.length ? h.results.map(attempt).join('; ') : 'not finished'],
  ];
}

/** The corner notes the summary should list under a house. */
export function expectedCornerNotes(h) {
  const yn = (v) => (v === null ? 'n/a' : v ? 'yes' : 'no');
  return h.corner.map((c) => `t ${c.t} (attempt ${c.attempt}): moved toward ${yn(c.toward)}; reached ${yn(c.reached)}${c.stillHigh ? ', still too high' : c.stillLow ? ', still too low' : ''}`);
}

/** "3 of 4 (75%)" to [3, 4]; "0 of 0" to [0, 0]; anything else to null. */
export function counts(text) {
  const m = /^(\d+) of (\d+)(?: \((\d+)%\))?$/.exec(String(text).trim());
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** The observation sheet's Log evidence columns and Summary matrix rows, read from the markdown. */
export function readSheet(markdown) {
  const table = (heading) => {
    const at = markdown.indexOf(heading);
    if (at < 0) return null;
    const lines = markdown.slice(at).split('\n').filter((l) => l.startsWith('|'));
    const cells = (l) => l.split('|').slice(1, -1).map((c) => c.trim());
    return { header: cells(lines[0]), rows: lines.slice(2).map(cells) };
  };
  const log = table('### Log evidence');
  const matrix = table('## Summary matrix');
  return { logColumns: log ? log.header : [], matrixRows: matrix ? matrix.rows.map((r) => ({ measure: r[0], row: r[1], bar: r[r.length - 3], status: r[r.length - 2] })) : [] };
}

/**
 * Fills the sheet's Log evidence row for a house from the summary as read on screen, the way a
 * facilitator copies it: each column from the summary row of the same name. Returns the row,
 * and the columns it could not fill.
 */
export function fillLogRow(columns, summaryRows, house, condition) {
  const row = {};
  const missing = [];
  for (const col of columns) {
    if (col === 'House') { row[col] = house; continue; }
    if (col === 'Condition') { row[col] = condition; continue; }
    const hit = summaryRows.find(([k]) => k === col) ?? summaryRows.find(([k]) => col.startsWith(`${k} (`));
    if (hit) row[col] = hit[1];
    else missing.push(col);
  }
  return { row, missing };
}

/**
 * The summary matrix's log rows for one participant, worked out from filled sheet rows only
 * (counts added up across houses, never percentages averaged), as the README says.
 */
export function matrixFromSheet(rows) {
  const sum = (cond, col) => rows.filter((r) => r.Condition === cond).reduce((acc, r) => {
    const c = counts(r[col]);
    return c ? [acc[0] + c[0], acc[1] + c[1]] : acc;
  }, [0, 0]);
  const total = (cond, col) => rows.filter((r) => r.Condition === cond).reduce((acc, r) => acc + Number(r[col] || 0), 0);
  return {
    actionabilityLean: sum('lean', 'Aim moved the way it said'),
    actionabilityPlain: sum('plain', 'Aim moved the way it said'),
    betterLean: sum('lean', 'Of those, next reading better'),
    betterPlain: sum('plain', 'Of those, next reading better'),
    noAimAfterLean: total('lean', 'No aim after it (behaviour only)'),
    noAimAfterPlain: total('plain', 'No aim after it (behaviour only)'),
  };
}
