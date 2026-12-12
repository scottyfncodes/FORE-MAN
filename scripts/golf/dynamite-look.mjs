/* iPad playtest of Dynamite Golf with real touches (`pnpm build && pnpm preview`, then
 *   node scripts/golf/dynamite-look.mjs [h1,h7] [portrait,landscape]
 * For each house and each way up it plays a round the way a thumb does: the touch goes down as the
 * shadow meets the ring and flicks toward the weak point it can see on the screen. It shoots the
 * tell, the toss in the air (shadow, ring, plumb line), the contact frame (arc, grade, flick), the
 * blast with its callout, a tap, and the result, and it measures the aim: the yaw each flick asked
 * for against the yaw to what it was flicked at. Writes docs/dynamite (or OUT) and prints the
 * console errors it saw. */
import { mkdirSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const OUT = process.env.OUT ?? new URL('../../docs/dynamite', import.meta.url).pathname;
const SCALE = Number(process.env.SCALE ?? 1);
const ids = (process.argv[2] ?? 'h1,h7').split(',');
const ways = (process.argv[3] ?? 'portrait,landscape').split(',');
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = [];
const report = [];

async function open(id, way, seed) {
  const dev = devices[way === 'landscape' ? 'iPad (gen 7) landscape' : 'iPad (gen 7)'];
  const ctx = await browser.newContext({ ...dev, deviceScaleFactor: SCALE });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${id} ${way} pageerror: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${id} ${way} console.error: ${m.text()}`); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__demoDay, null, { timeout: 60_000 });
  await page.evaluate(() => { const d = window.__demoDay.golf.data.dynamite; d.reached = 9; d.rounds = 3; d.taught = 99; });
  page.cdp = await ctx.newCDPSession(page);
  await page.evaluate(([id, seed]) => window.__demoDay.go('dynamite', { id, seed: String(seed) }), [id, seed]);
  await page.waitForFunction(() => window.__dynamite?.round, null, { timeout: 30_000 });
  return { ctx, page };
}

const snap = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` });
const hold = (page, on) => page.evaluate((on) => window.__dynamite.hold(on), on);
/** A touch, stamped with the time it happened (s since the epoch), as a real screen stamps it, so the flick's speed is the speed it was made at. */
const finger = (page, type, x, y, timestamp = Date.now() / 1000) => page.cdp.send('Input.dispatchTouchEvent', { type, timestamp, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 14, radiusY: 14 }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits for a toss in the air and stops time at `lead` seconds before its perfect moment (or at a share of its flight). */
async function holdBefore(page, lead) {
  await page.waitForFunction((lead) => {
    const d = window.__dynamite;
    const p = d.plan();
    if (!p || p.age < p.at - lead) return false;
    d.hold(true);
    return true;
  }, lead, { timeout: 60_000, polling: 'raf' });
}

/** What to flick at: the deepest weak point still standing, as the player sees it, and the yaw to it from the ring. */
const target = (page) => page.evaluate(() => {
  const d = window.__dynamite;
  const r = d.round;
  const th = r.throwInPlay;
  const w = r.world.weak.filter((s) => s.alive && r.world.parts[s.part].state === 0).sort((a, b) => b.depth - a.depth)[0];
  if (!th || !w) return null;
  const z = { x: th.x0 + th.vx * th.tStar, z: th.z0 + th.vz * th.tStar };
  const zone = d.screen(z.x, th.y0 + th.vy * th.tStar - 0.5 * th.g * th.tStar * th.tStar, z.z);
  const at = d.screen(w.x, w.y, w.z);
  return { kind: w.kind, zone, at, yaw: (Math.atan2(w.x - z.x, z.z - w.z) * 180) / Math.PI };
});

/**
 * One swing the way a thumb makes it: down on the perfect moment (time stopped there, so a slow
 * headless frame cannot spoil it), then a flick toward the target over real milliseconds, the
 * speed of a firm flick, while the ball is still on its way.
 */
async function flickAt(page, aimed, { lengthPx = 230, steps = 7, gapMs = 11 } = {}) {
  await holdBefore(page, 0);
  // Read the target off this toss, now it is in the air: the ring moves from throw to throw.
  const t = (await target(page)) ?? aimed;
  const { width, height } = page.viewportSize();
  const x0 = width * 0.56;
  const y0 = height * 0.84;
  const dx = t.at.x - x0;
  const dy = t.at.y - y0;
  const k = lengthPx / Math.hypot(dx, dy);
  // The flick, over real milliseconds (its speed is read from the event times) with the world
  // held on the beat, so a slow headless frame cannot make it late. It swings once it has
  // travelled far enough, and keeps aiming until the thumb stops.
  const t0 = Date.now() / 1000;
  await finger(page, 'touchStart', x0, y0, t0);
  for (let i = 1; i <= steps; i++) {
    await sleep(gapMs);
    await finger(page, 'touchMove', x0 + (dx * k * i) / steps, y0 + (dy * k * i) / steps, t0 + (i * gapMs) / 1000);
  }
  const asked = await page.evaluate(() => window.__dynamite.round.plan?.shot ?? null);
  await hold(page, false);
  return { asked, t };
}

async function play(id, way, seed) {
  const { ctx, page } = await open(id, way, seed);
  const tag = `${id}-${way}`;
  // The tell: the lamp lit, FORE over the launcher, the ring on the lawn.
  await page.waitForFunction(() => window.__dynamite.round.phase === 'telegraph', null, { timeout: 30_000, polling: 'raf' });
  await sleep(450);
  await hold(page, true);
  await snap(page, `${tag}-1-tell`);
  await hold(page, false);
  // In the air: the shadow on its way to the ring.
  await holdBefore(page, 0.45);
  await snap(page, `${tag}-2-toss`);
  const t = await target(page);
  await hold(page, false);
  const rows = [];
  for (let n = 0; n < 12; n++) {
    const over = await page.evaluate(() => window.__dynamite.round.over || window.__dynamite.round.jobDone);
    if (over) break;
    const tt = n === 0 ? t : await target(page).catch(() => null);
    if (!tt) {
      // Nothing left to aim at: a tap on the beat.
      await holdBefore(page, 0);
      const vh = page.viewportSize().height;
      // Down and up while time is held, so a slow headless frame between them cannot make it late.
      await finger(page, 'touchStart', page.viewportSize().width * 0.5, vh * 0.8);
      await finger(page, 'touchEnd');
      await hold(page, false);
      await page.waitForFunction(() => window.__dynamite.round.phase !== 'flight', null, { timeout: 30_000, polling: 'raf' });
      continue;
    }
    const f = await flickAt(page, tt);
    // The contact frame: well into the hit-stop, with the arc drawn and the grade up.
    const caught = await page.waitForFunction(() => { const d = window.__dynamite; if (d.show.hitStop > 0 && d.show.hitStop < 0.08) { d.hold(true); return true; } return d.round.phase !== 'flight'; }, null, { timeout: 20_000, polling: 'raf' }).then(() => page.evaluate(() => window.__dynamite.show.hitStop > 0));
    if (caught && n < 2) await snap(page, `${tag}-3-contact-${n}`);
    await finger(page, 'touchEnd');
    await hold(page, false);
    // The blast and its callout.
    if (n < 2) {
      await page.waitForFunction(() => document.querySelector('.dy-pop.show'), null, { timeout: 8000, polling: 'raf' }).catch(() => null);
      await sleep(120);
      await snap(page, `${tag}-4-blast-${n}`);
    }
    await page.waitForFunction(() => ['gap', 'won', 'lost'].includes(window.__dynamite.round.phase) || window.__dynamite.round.jobDone, null, { timeout: 30_000, polling: 'raf' });
    const st = await page.evaluate(() => ({ pct: window.__dynamite.show.pct, weak: window.__dynamite.round.stats.weak, grade: window.__dynamite.round.plan?.grade }));
    rows.push({ n, kind: f.t.kind, want: +f.t.yaw.toFixed(1), got: f.asked ? +f.asked.yaw.toFixed(1) : null, power: f.asked ? +f.asked.power.toFixed(2) : null, grade: st.grade, pct: st.pct, weak: st.weak });
  }
  // The crate, swung at with a tap, and the result.
  if (await page.evaluate(() => window.__dynamite.round.jobDone && !window.__dynamite.round.over)) {
    await page.waitForFunction(() => window.__dynamite.round.crate && window.__dynamite.round.phase === 'flight', null, { timeout: 30_000, polling: 'raf' });
    await holdBefore(page, 0);
    await finger(page, 'touchStart', page.viewportSize().width * 0.5, page.viewportSize().height * 0.8);
    await finger(page, 'touchEnd');
    await hold(page, false);
    await sleep(900);
    await snap(page, `${tag}-5-crate`);
  }
  await page.waitForFunction(() => document.querySelector('.dy-done'), null, { timeout: 40_000, polling: 300 }).catch(() => null);
  await sleep(500);
  await snap(page, `${tag}-6-done`);
  const stats = await page.evaluate(() => ({ ...window.__dynamite.round.stats, won: window.__dynamite.round.phase === 'won' }));
  report.push({ tag, stats, rows });
  await ctx.close();
}

let seed = 11;
for (const id of ids) for (const way of ways) await play(id, way, seed++);
await browser.close();
for (const r of report) {
  console.log(`\n${r.tag}: ${r.stats.won ? 'WON' : 'not won'} in ${r.stats.throws}, hits ${r.stats.hits}, perfect ${r.stats.perfect}, inside ${r.stats.inside}, weak ${r.stats.weak}`);
  for (const row of r.rows) console.log(`  #${row.n} at ${row.kind}: wanted yaw ${row.want}, flick gave ${row.got} (power ${row.power}), ${row.grade}, bar ${row.pct}%, weak ${row.weak}`);
}
console.log(problems.length ? `\nProblems:\n${problems.join('\n')}` : '\nNo console errors.');
