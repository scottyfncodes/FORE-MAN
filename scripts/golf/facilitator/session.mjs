/**
 * The facilitator session, scripted: the acceptance gate's nine steps
 * (docs/usability/judge-playtest/README.md, "Acceptance gate") plus the consent, decline and
 * rotation paths, run end to end through the real buttons on whatever browser a driver gives it.
 *
 * The participant is played by a script that hears only the caddie's words, the way a person
 * does: it parses "Try lower, and further left." and moves the aim, sometimes follows, sometimes
 * not, re-asks, changes only the pull and shoots, so every column of the summary gets exercised.
 * The facilitator part reads the Playtest summary off the screen, fills the observation sheet
 * from it alone, and checks every number against an independent scoring of the record shown
 * under "The record" (score.mjs). Nothing is read from the game's own scoring code.
 *
 * A driver is { name, open(url, { fresh }), js(fn, ...args), tap(regexpSource), screenshot(name), extraChecks?() }.
 */
import { counts, expectedCornerNotes, expectedRows, fillLogRow, matrixFromSheet, readSheet, score } from './score.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEAN_WORDS = /Try (higher|lower|further|nearer|the (left|right) corner)|Wrong wall|You are close/;

export async function runFacilitatorSession(driver, { base, sheetMarkdown, log = console.log }) {
  const checks = [];
  const heard = [];
  const records = [];
  const check = (step, id, ok, detail = '') => {
    checks.push({ step, id, ok: !!ok, detail: String(detail).slice(0, 400) });
    log(`  ${ok ? 'ok  ' : 'FAIL'} [${step}] ${id}${detail ? `: ${String(detail).slice(0, 160)}` : ''}`);
  };
  const url = (q) => `${base}${q}`;

  // How long to wait for the game itself (a house to build, a shot to settle, the caddie to
  // answer) before calling it hung. A ceiling, not a target: software-rendered CI browsers can
  // take minutes; how long things really take is measured and reported separately.
  const GAME = 300_000;
  const wait = async (fn, args, what, timeout = 120_000) => {
    const until = Date.now() + timeout;
    for (;;) {
      let v;
      try { v = await driver.js(fn, ...args); } catch { v = undefined; }
      if (v) return v;
      if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
      await sleep(200);
    }
  };
  const tap = async (re) => { await driver.tap(re); await sleep(350); };
  const storage = () => driver.js(() => {
    const all = (s) => Object.fromEntries(Array.from({ length: s.length }, (_, i) => [s.key(i), s.getItem(s.key(i))]));
    return JSON.stringify({ local: all(localStorage), session: all(sessionStorage), cookie: document.cookie });
  });
  const buttons = () => driver.js(() => [...document.querySelectorAll('.sheet-actions button')].map((b) => b.textContent.trim()));

  const housesOpen = async () => {
    await tap('^The Street$');
    await wait(() => !!document.querySelector('.dd-rows'), [], 'the houses list');
    return driver.js(() => [...document.querySelectorAll('.dd-rows button')].filter((b) => !b.disabled).map((b) => b.querySelector('.dd-row-no').textContent).join(','));
  };
  const enterHouse = async (no) => {
    await tap(`^House ${no},`);
    await wait((n) => !!window.__golf && window.__golf.caddie.ready && window.__golf.session.phase === 'aim' && (document.querySelector('.dd-hud-title')?.textContent ?? '').startsWith(n), [no], `house ${no}`, GAME);
    return driver.js(() => { const i = window.__golf.session.world.info; return { W: i.W, wallTop: i.wallTop, box: i.interior, shots: window.__golf.session.shotsLeft }; });
  };
  const aimAt = (a, pull) => driver.js((x, y, z, p) => window.__golf.aimAt(x, y, z, p), a.x, a.y, a.z, pull);
  const caption = () => driver.js(() => { const c = document.querySelector('.dd-caption'); return c && c.classList.contains('show') ? c.textContent : ''; });
  const waits = [];
  const ask = async () => {
    await wait(() => window.__golf.show.atTee || window.__golf.session.completed, [], 'the camera back at the tee', GAME);
    const t0 = Date.now();
    await driver.tap('^Caddie$');
    await wait(() => !window.__golf.caddie.searching, [], 'the caddie', GAME);
    waits.push(Date.now() - t0);
    await sleep(120);
    const said = await caption();
    heard.push(said);
    return said;
  };
  const over = () => driver.js(() => { const k = document.querySelector('.sheet-wrap .dd-kicker'); return k ? k.textContent : ''; });
  const shoot = async () => {
    // A shot is taken once the camera is home at the tee (after a collapse it eases back), as a person's is.
    await wait(() => window.__golf.session.phase === 'aim' && window.__golf.show.atTee, [], 'the camera back at the tee', GAME);
    const before = await driver.js(() => window.__golf.session.shotsUsed);
    await driver.js(() => window.__golf.fire());
    if ((await driver.js(() => window.__golf.session.shotsUsed)) === before) throw new Error('the shot did not go');
    await wait(() => window.__golf.session.phase === 'aim', [], 'the shot to settle', GAME);
    const end = await driver.js(() => window.__golf.session.completed || window.__golf.session.shotsLeft === 0);
    if (end) await wait(() => !!document.querySelector('.sheet-wrap .dd-kicker'), [], 'the end-of-house sheet', 10_000);
    return end ? await over() : '';
  };
  const pause = async () => {
    await tap('^Pause$');
    await wait(() => [...document.querySelectorAll('.sheet-actions button')].some((b) => b.textContent.trim() === 'Resume'), [], 'the pause menu to open', 15_000);
    return buttons();
  };

  /** Reads the Playtest summary as it is on screen, opens The record, and goes back to the game. */
  const readSummary = async (shotName) => {
    await wait(() => !!document.querySelector('.pt-summary'), [], 'the summary', 10_000);
    const view = await driver.js(() => {
      const el = document.querySelector('.pt-summary');
      return {
        lede: el.querySelector('.dd-lede')?.textContent ?? '',
        houses: [...el.querySelectorAll('.pt-house')].map((s) => ({
          title: s.querySelector('h3').textContent,
          rows: [...s.querySelectorAll('.pt-row')].map((r) => [r.children[0].textContent, r.children[1].textContent]),
          notes: [...s.querySelectorAll('.pt-note')].map((n) => n.textContent),
        })),
        // Legibility at phone size: the smallest text, anything wider than the screen, and the buttons' height.
        minFont: Math.min(...[...el.querySelectorAll('.pt-row span, .pt-row b, .pt-note, .dd-lede')].map((n) => parseFloat(getComputedStyle(n).fontSize))),
        overflow: [...el.querySelectorAll('.pt-row, .pt-note, h3')].filter((n) => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > window.innerWidth + 1).length,
        minButton: Math.min(...[...el.querySelectorAll('button, summary')].map((b) => b.getBoundingClientRect().height)),
      };
    });
    if (shotName) await driver.screenshot(`${shotName}-summary`);
    await tap('^The record$');
    // Opening it brings it up into view (smoothly, unless Reduce motion is on): wait for it, as a person would.
    await wait(() => { const p = document.querySelector('.pt-record pre'); const r = p && p.getBoundingClientRect(); return !!r && r.height > 40 && r.top < window.innerHeight; }, [], 'the record to come into view', 5000).catch(() => {});
    const rec = await driver.js(() => {
      const d = document.querySelector('.pt-record');
      const pre = d.querySelector('pre');
      const r = pre.getBoundingClientRect();
      return { open: d.open, text: pre.textContent, visible: r.height > 40 && r.top < window.innerHeight, scrolls: getComputedStyle(pre).overflowY === 'auto' || getComputedStyle(pre).overflowY === 'scroll' || pre.scrollHeight <= pre.clientHeight + 1 };
    });
    if (shotName) await driver.screenshot(`${shotName}-record`);
    await tap('^Back to the game$');
    const closed = await wait(() => !document.querySelector('.pt-summary'), [], 'the summary to close', 5000).catch(() => false);
    let record = null;
    try { record = JSON.parse(rec.text); } catch { /* checked below */ }
    return { ...view, rec, record, closed: !!closed };
  };

  /** Checks a summary against the independent scoring of the record it shows, and fills the sheet from it. */
  const sheet = readSheet(sheetMarkdown);
  const sheetRows = [];
  const verify = (step, view, condition, houseNo) => {
    check(step, `summary opened and closed with "Back to the game"`, view.closed);
    check(step, 'The record opens on the page, readable and scrolling inside it', view.rec.open && view.rec.visible && view.rec.scrolls);
    check(step, 'The record is the in-page record, format foreman-golf-playtest/2', view.record && view.record.format === 'foreman-golf-playtest/2', view.record ? view.record.format : 'not JSON');
    check(step, `condition shown as ${condition}`, view.lede.startsWith(`Condition: ${condition}.`) && view.record?.judge === condition, view.lede);
    check(step, 'legible at phone size: text 12 px or more, nothing wider than the screen, buttons 44 px or taller', view.minFont >= 12 && view.overflow === 0 && view.minButton >= 44, `font ${view.minFont}px, overflow ${view.overflow}, button ${Math.round(view.minButton)}px`);
    if (!view.record) return null;
    records.push(view.record);
    const scored = score(view.record.entries).filter((h) => view.record.entries.some((e) => e.house === h.house && e.type === 'start' && e.caddie === 'judge'));
    check(step, 'the summary lists exactly the judge houses in the record', view.houses.length === scored.length, `${view.houses.map((h) => h.title).join(', ')}`);
    view.houses.forEach((hs, i) => {
      const want = scored[i] ? expectedRows(scored[i]) : [];
      const bad = want.filter(([k, v], j) => !hs.rows[j] || hs.rows[j][0] !== k || hs.rows[j][1] !== v);
      check(step, `${hs.title}: every row matches an independent scoring of the record`, bad.length === 0 && hs.rows.length === want.length, bad.map(([k, v]) => `${k}: shown "${hs.rows.find((r) => r[0] === k)?.[1]}", expected "${v}"`).join('; '));
      const notes = scored[i] ? expectedCornerNotes(scored[i]) : [];
      check(step, `${hs.title}: corner notes match (${notes.length})`, JSON.stringify(notes) === JSON.stringify(hs.notes), hs.notes.join(' | '));
      for (const [k, v] of hs.rows) if (/^(Aim moved|Of those|All followed)/.test(k)) check(step, `${hs.title}: "${k}" reads as n of d`, counts(v) !== null, v);
    });
    const target = view.houses.find((h) => h.title.startsWith(houseNo));
    if (target) {
      const { row, missing } = fillLogRow(sheet.logColumns, target.rows, houseNo, condition);
      check(5, `${target.title}: every Log evidence column filled from the summary alone`, missing.length === 0 && sheet.logColumns.length > 5, missing.join(', '));
      sheetRows.push({ ...row, house: scored.find((h) => h.house === `h${Number(houseNo)}`) });
    }
    return scored;
  };

  // The participant: hears the words, moves the aim. Step 0.6 m, inside the walls.
  const follow = (words, a, g, sign = 1) => {
    const n = { ...a };
    const yMax = g.wallTop - 0.3;
    const step = 0.6 * sign;
    const wall = /Wrong wall\. Try the (front|back|left|right) one\./.exec(words);
    if (wall && sign > 0) {
      const f = wall[1];
      if (f === 'front') return { x: 0, y: a.y, z: 0.02 };
      if (f === 'back') return { x: a.x, y: a.y, z: g.box.minZ - 0.1 };
      return { x: (f === 'right' ? 1 : -1) * (g.W / 2 + 0.02), y: a.y, z: g.box.maxZ - 0.7 };
    }
    const corner = /Try the (left|right) corner(?:, and (higher|lower))?\./.exec(words);
    const plain = /Try (higher|lower)?(?:, and )?(further left|further right|nearer the front|further back)?\./.exec(words);
    // Told the corner, a person goes to it (not a step toward it); told the wrong way, a step away.
    if (corner && sign > 0) n.x = (corner[1] === 'right' ? 1 : -1) * (g.W / 2 - 0.3);
    const up = corner ? corner[2] : plain ? plain[1] : undefined;
    const across = corner ? (sign > 0 ? undefined : `further ${corner[1]}`) : plain ? plain[2] : undefined;
    const onSide = Math.abs(a.x) > g.W / 2 - 0.2;
    if (up) n.y += up === 'higher' ? step : -step;
    if (across === 'further left') n.x -= step;
    if (across === 'further right') n.x += step;
    if (across === 'further back' && onSide) n.z -= step;
    if (across === 'nearer the front' && onSide) n.z += step;
    if (!up && !across && !corner) { n.x += 0.6 * (a.x > 0 ? -1 : 1); n.y += 0.1; } // no direction heard: look around
    n.y = Math.max(0.6, Math.min(yMax, n.y));
    if (!onSide) n.x = Math.max(-g.W / 2 + 0.2, Math.min(g.W / 2 - 0.2, n.x));
    return n;
  };

  /** Plays a judge house to a plan; returns what happened. */
  const playJudgeHouse = async (no, condition, plan, { midSummary = false, opening = null } = {}) => {
    const g = await enterHouse(no);
    let a = { x: -1.5, y: 1.6, z: 0.02 };
    let pull = 0.85;
    let ended = '';
    let asks = 0;
    if (opening) {
      // A first shot straight away, then the aim the participant starts asking from.
      await aimAt(opening.shot, opening.shot.pull);
      await shoot();
      await wait(() => window.__golf.caddie.ready, [], 'the caddie after the opening shot', GAME);
      a = opening.aim;
    }
    if (midSummary) {
      // Step 2 and 3: the pause menu, and an unfinished attempt in the summary.
      const menu = await pause();
      check(2, 'Pause shows "Playtest summary (n)" and no save or download button', menu.some((b) => /^Playtest summary \(\d+\)$/.test(b)) && !menu.some((b) => /save|download|export|share/i.test(b)), menu.join(' / '));
      await tap('^Playtest summary');
      const mid = await readSummary(`h${Number(no)}-mid`);
      const row = mid.houses.find((h) => h.title.startsWith(no))?.rows.find((r) => r[0] === 'Attempts')?.[1] ?? '';
      check(3, 'an unfinished attempt shows "in progress" with its shots so far', /^1: in progress, 1 shot, \d+ roof down$/.test(row), row);
      verify(3, mid, condition, no);
      sheetRows.pop(); // the mid-house copy is not the one the sheet keeps
      records.pop();
      midSummary = false;
    }
    await aimAt(a, pull);
    let words = await ask();
    asks++;
    const said = [words];
    for (const act of plan) {
      if (ended) break;
      if (act === 'shoot') {
        ended = await shoot();
        if (ended) break;
        words = await ask();
        asks++;
        said.push(words);
        continue;
      }
      if (act === 'follow') a = follow(words, a, g, 1);
      if (act === 'wrong') a = follow(words, a, g, -1);
      if (act === 'pull') pull = pull === 0.85 ? 1 : 0.85;
      if (act !== 'again') await aimAt(a, pull);
      words = await ask();
      asks++;
      said.push(words);
    }
    return { ended, asks, said };
  };

  /** Leaves the house the way a facilitator does: summary first, then the houses list. */
  const summaryThenLeave = async (no, condition, ended) => {
    if (ended) {
      const sheetButtons = await buttons();
      check(2, `end of house ${no} ("${ended}") offers the summary and The Street`, sheetButtons.some((b) => /^Playtest summary \(\d+\)$/.test(b)) && sheetButtons.some((b) => /^The Street$/.test(b)), sheetButtons.join(' / '));
      await tap('^Playtest summary');
    } else {
      await pause();
      await tap('^Playtest summary');
    }
    const view = await readSummary(`h${Number(no)}-${condition}`);
    const scored = verify(4, view, condition, no);
    await pause();
    await tap('^The Street$');
    await wait(() => !!document.querySelector('.dd-rows'), [], 'the houses list');
    return scored;
  };

  // The plan the participant plays on each judge house (one attempt, within the house's 4 shots).
  const PLAN = ['follow', 'follow', 'again', 'shoot', 'follow', 'pull', 'wrong', 'follow', 'shoot', 'follow', 'follow', 'shoot'];
  const errors = [];
  try {
    // ---- 1: a fresh private tab with ?playtest
    await driver.open(url('?playtest&pulse=ignore'), { fresh: true });
    await wait(() => !!document.querySelector('.dd-title'), [], 'the title screen');
    const optedOut = await wait(() => localStorage.getItem('pulse:ignore') === '1', [], 'Pulse to read &pulse=ignore', 15_000).catch(() => false);
    check(1, '&pulse=ignore: the analytics script has opted this browser out (pulse:ignore set)', optedOut);
    const open1 = await housesOpen();
    check(1, 'fresh tab: The Street shows 01, 06, 08 and 10 open, the rest locked', open1 === '01,06,08,10', open1);
    await driver.screenshot('houses-playtest');

    // Warm-up, house 1 (the caddie points).
    const g1 = await enterHouse('01');
    await aimAt({ x: 0, y: 1.2, z: 0.02 }, 0.85);
    const w1 = await ask();
    check(1, 'warm-up house 1: the caddie answers', w1.length > 10 && !LEAN_WORDS.test(w1), w1);
    await shoot();
    void g1;
    await pause();
    await tap('^The Street$');

    // ---- 2 to 5: house 6 under the lean
    // House 6 after one soft shot on the left of the front wall: the best spot moves round onto the
    // left wall, so asking from high on the front gets a corner verdict. The touch point is aimed off
    // for the house's wind (solve.ts aimOff, worked out in the sim) so the pure strike lands at (-2, 1.4).
    const h6 = await playJudgeHouse('06', 'lean', PLAN, { midSummary: true, opening: { shot: { x: -2.9918, y: 1.4275, z: -0.02, pull: 0.75 }, aim: { x: -2, y: 3.65, z: 0.02 } } });
    check(2, 'house 6: a corner verdict came up and the participant went to the corner', h6.said.some((x) => /Try the (left|right) corner/.test(x)), h6.said.filter((x) => /corner/.test(x)).join(' | '));
    check(2, `house 6 ended on its last shot ("${h6.ended}")`, !!h6.ended, h6.ended);
    check(2, 'house 6: the participant asked, heard and shot', h6.asks >= 3, `${h6.asks} asks`);
    check(2, 'house 6 (lean): at least one verdict carried a lean', h6.said.some((s) => LEAN_WORDS.test(s)), h6.said.slice(0, 3).join(' | '));
    const s6 = await summaryThenLeave('06', 'lean', h6.ended);
    const rec6 = records[records.length - 1];
    check(4, 'the record holds what the participant heard, in order', rec6 && JSON.stringify(rec6.entries.filter((e) => e.type === 'answer' && e.house === 'h6').map((e) => e.said)) === JSON.stringify(h6.said), '');
    void s6;

    // ---- 6: edit the address to plain, in the same tab
    await driver.open(url('?playtest&judge=plain&pulse=ignore'));
    await wait(() => !!document.querySelector('.dd-title'), [], 'the title screen');
    const kicker = await driver.js(() => document.querySelector('.dd-kicker')?.textContent ?? '');
    check(6, 'after switching to plain the title is on house 6', kicker === 'House 06 of 10', kicker);
    const open6 = await housesOpen();
    check(6, 'after switching to plain, 06, 08 and 10 are still open', /(^|,)06,.*08,.*10$/.test(open6) && open6.startsWith('01'), open6);
    const h8 = await playJudgeHouse('08', 'plain', PLAN);
    check(6, 'house 8 (plain): no verdict carries a lean', h8.said.every((s) => !LEAN_WORDS.test(s)), h8.said.filter((s) => LEAN_WORDS.test(s)).join(' | '));
    await summaryThenLeave('08', 'plain', h8.ended);

    // ---- the third house, back under the lean (the rotation's third page)
    await driver.open(url('?playtest&pulse=ignore'));
    await wait(() => !!document.querySelector('.dd-title'), [], 'the title screen');
    const open10 = await housesOpen();
    check(6, 'after switching back to the lean, 06, 08 and 10 are still open', /(^|,)06,.*08,.*10$/.test(open10), open10);
    const h10 = await playJudgeHouse('10', 'lean', [...PLAN, 'follow', 'shoot']);
    check(6, `house 10 ended on its last shot ("${h10.ended}")`, !!h10.ended, h10.ended);
    await summaryThenLeave('10', 'lean', h10.ended);

    // The sheet's summary matrix, from the copied rows only, against the records.
    const matrix = matrixFromSheet(sheetRows);
    const sum = (cond, f) => sheetRows.filter((r) => r.Condition === cond).reduce((acc, r) => [acc[0] + f(r.house)[0], acc[1] + f(r.house)[1]], [0, 0]);
    const exp = { lean: sum('lean', (h) => [h.followed, h.eligible]), plain: sum('plain', (h) => [h.followed, h.eligible]) };
    check(5, 'the sheet\'s 70% row, added up from the copied counts, equals the records', JSON.stringify(matrix.actionabilityLean) === JSON.stringify(exp.lean) && JSON.stringify(matrix.actionabilityPlain) === JSON.stringify(exp.plain), `lean ${matrix.actionabilityLean.join(' of ')}, plain ${matrix.actionabilityPlain.join(' of ')}`);
    check(5, 'three judge houses copied: two lean, one plain', sheetRows.length === 3 && sheetRows.filter((r) => r.Condition === 'lean').length === 2, sheetRows.map((r) => `${r.House} ${r.Condition}`).join(', '));

    const after = await storage();
    const leaked = records.filter((r) => after.includes(r.started) || /"entries"|"leanSaid"|"said"/.test(after));
    check(8, 'storage and cookies hold nothing of any record', leaked.length === 0, after.slice(0, 200));

    // ---- 7: a participant who declines
    await driver.open(url('?playtest=norecord&pulse=ignore'), { fresh: true });
    await wait(() => !!document.querySelector('.dd-title'), [], 'the title screen');
    const open7 = await housesOpen();
    check(7, '?playtest=norecord: 06, 08 and 10 open', open7 === '01,06,08,10', open7);
    await enterHouse('06');
    await aimAt({ x: -1.5, y: 1.6, z: 0.02 }, 0.85);
    const w7 = await ask();
    check(7, '?playtest=norecord: the caddie still judges with the lean', LEAN_WORDS.test(w7), w7);
    check(7, '?playtest=norecord: no record is kept', (await driver.js(() => window.__golf.playtest)) === null);
    const menu7 = await pause();
    check(7, '?playtest=norecord: the pause menu has no Playtest summary', !menu7.some((b) => /playtest/i.test(b)), menu7.join(' / '));
    await tap('^Resume$');

    // ---- 9: the plain address in a fresh tab
    await driver.open(url(''), { fresh: true });
    await wait(() => !!document.querySelector('.dd-title'), [], 'the title screen');
    // The front door is the courses; Classic, whose houses these are, is on the practice ground.
    await driver.js(() => window.__demoDay.go('classic-golf'));
    const open9 = await housesOpen();
    check(9, 'without ?playtest, a fresh tab opens only house 1', open9 === '01', open9);
    await driver.screenshot('houses-normal');
  } catch (e) {
    errors.push(String(e && e.stack ? e.stack : e));
    check('-', 'the session ran to the end', false, String(e));
    try { await driver.screenshot('error'); } catch { /* nothing more to show */ }
  }
  if (waits.length) {
    const w = [...waits].sort((x, y) => x - y);
    check('-', `caddie answer time, tap to answer (measured, not gated): median ${w[w.length >> 1]} ms, slowest ${w[w.length - 1]} ms over ${w.length} asks`, true);
  }
  if (driver.extraChecks) for (const c of await driver.extraChecks(records)) check(c.step, c.id, c.ok, c.detail);
  // A step with no check is a step not done: never a silent pass.
  for (let step = 1; step <= 9; step++) if (!checks.some((c) => c.step === step)) check(step, `gate step ${step} was checked`, false, 'no check ran for this step');
  return { driver: driver.name, checks, ok: checks.length > 0 && checks.every((c) => c.ok), heard, started: records.map((r) => r.started), records, sheetRows: sheetRows.map(({ house: _h, ...r }) => r), errors };
}
