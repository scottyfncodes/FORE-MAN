/* Phone screenshots of Dynamite Golf (`pnpm build && pnpm preview`, then
 *   node scripts/golf/dynamite-look.mjs [h1,h7] [portrait,landscape]
 * For each house and each way up: the title, the load map, the call, the aimer, the contact
 * frame, the blast and its smoke, a miss with its mark, a double, the crate finale and the result
 * card, all driven by real touches. Writes docs/dynamite (or OUT) and prints the console
 * errors it saw. */
import { mkdirSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const OUT = process.env.OUT ?? new URL('../../docs/dynamite', import.meta.url).pathname;
// 1 keeps the saved set small; SCALE=2 for a closer look.
const SCALE = Number(process.env.SCALE ?? 1);
const ids = (process.argv[2] ?? 'h1,h7').split(',');
const ways = (process.argv[3] ?? 'portrait,landscape').split(',');
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = [];
const D = () => window.__dynamite;

async function open(id, way, { fresh = false, seed = 11 } = {}) {
  const dev = devices[way === 'landscape' ? 'iPhone 13 landscape' : 'iPhone 13'];
  const ctx = await browser.newContext({ ...dev, deviceScaleFactor: SCALE });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${id} ${way} pageerror: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${id} ${way} console.error: ${m.text()}`); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__demoDay, null, { timeout: 60_000 });
  if (!fresh) await page.evaluate(() => { const d = window.__demoDay.golf.data.dynamite; d.reached = 9; d.rounds = 3; d.taught = 99; });
  // Real touches, so the aimer rides above the thumb as it does on a phone.
  page.cdp = await ctx.newCDPSession(page);
  return { ctx, page, start: async () => {
    await page.evaluate(([id, seed]) => window.__demoDay.go('dynamite', { id, seed: String(seed) }), [id, seed]);
    await page.waitForFunction(() => window.__dynamite?.round, null, { timeout: 30_000 });
  } };
}

const snap = (page, name) => (!only || only.some((o) => name.includes(o)) ? page.screenshot({ path: `${OUT}/${name}.png` }) : null);
const hold = (page, on) => page.evaluate((on) => window.__dynamite.hold(on), on);
const phase = (page, p, extra = 'true') => page.waitForFunction(`window.__dynamite.round.phase === '${p}' && (${extra})`, null, { timeout: 60_000, polling: 'raf' });
/** Stops time once the stick in the air has flown this share of its arc. */
const holdAtAge = (page, share) => page.waitForFunction((share) => {
  const d = window.__dynamite;
  const s = d.round.current.find((k) => k.alive && !k.loose);
  if (d.round.phase !== 'flight' || !s || s.age < s.th.end * share) return false;
  d.hold(true);
  return true;
}, share, { timeout: 60_000, polling: 'raf' });

const finger = (page, type, x, y) => page.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 18, radiusY: 18 }] });

/** With time stopped: put the thumb down so the aimer sits on this spot, and drag a touch into it. Leaves the thumb down. */
async function aimAt(page, at) {
  const lift = await page.evaluate(() => window.__dynamite.lift);
  await finger(page, 'touchStart', at.x - 10, at.y + lift + 8);
  await finger(page, 'touchMove', at.x - 4, at.y + lift + 3);
  await finger(page, 'touchMove', at.x, at.y + lift);
}

/** With time stopped: hold the aimer where the ball meets the stick in the air. Leaves the thumb down. */
async function aim(page, off = { x: 0, y: 0 }) {
  const at = await page.evaluate((off) => {
    const d = window.__dynamite;
    const p = d.plan();
    return p ? d.screen(p.x + off.x, p.y + off.y) : null;
  }, off);
  if (!at) throw new Error('nothing in the air to plan for');
  await aimAt(page, at);
  return at;
}

const letGo = (page) => finger(page, 'touchEnd');

/** One clean hit on whatever is thrown next, at this share of its arc. */
async function hit(page, share = 0.45) {
  await holdAtAge(page, share);
  await aim(page);
  await letGo(page);
  await hold(page, false);
  await page.waitForFunction(() => window.__dynamite.round.phase !== 'flight', null, { timeout: 30_000, polling: 'raf' });
}

async function tour(id, way) {
  const tag = `${id}-${way}`;
  const { ctx, page, start } = await open(id, way);
  await start();
  await page.waitForTimeout(700);
  await snap(page, `${tag}-1-load-map`);
  await phase(page, 'telegraph');
  await page.waitForTimeout(380);
  await snap(page, `${tag}-2-telegraph`);
  // The aimer on the first stick, the thumb still down.
  await holdAtAge(page, 0.42);
  await aim(page);
  await page.waitForTimeout(120);
  await snap(page, `${tag}-3-aim`);
  await letGo(page);
  await hold(page, false);
  // The contact frame: time stops again inside the hit-stop.
  await page.waitForFunction(() => { const d = window.__dynamite; if (d.show.hitStop > 0) { d.hold(true); return true; } return false; }, null, { timeout: 20_000, polling: 'raf' });
  await page.waitForTimeout(60);
  await snap(page, `${tag}-4-contact`);
  await hold(page, false);
  await page.waitForTimeout(190);
  await snap(page, `${tag}-5-blast`);
  await page.waitForTimeout(650);
  await snap(page, `${tag}-6-smoke`);
  // A miss: swing at where the stick is, not where it will be.
  await holdAtAge(page, 0.3);
  const st = await page.evaluate(() => { const d = window.__dynamite; const s = d.round.current.find((k) => k.alive); return d.screen(s.x, s.y); });
  await aimAt(page, st);
  await letGo(page);
  await hold(page, false);
  await page.waitForFunction(() => window.__dynamite.round.streak === 0 && window.__dynamite.round.world.balls.some((b) => b.passed), null, { timeout: 20_000, polling: 'raf' }).catch(() => problems.push(`${tag}: the miss did not register`));
  await page.waitForTimeout(260);
  await snap(page, `${tag}-7-miss`);
  // Three in a row, then the double.
  for (let i = 0; i < 6 && !(await page.evaluate(() => window.__dynamite.round.double && window.__dynamite.round.phase === 'telegraph')); i++) {
    if (await page.evaluate(() => window.__dynamite.round.over || window.__dynamite.round.jobDone)) break;
    await hit(page, 0.4);
    await page.waitForFunction(() => ['telegraph', 'won', 'lost'].includes(window.__dynamite.round.phase), null, { timeout: 30_000, polling: 'raf' });
  }
  if (await page.evaluate(() => window.__dynamite.round.double)) {
    await page.waitForTimeout(400);
    await snap(page, `${tag}-8-double-call`);
    await holdAtAge(page, 0.3);
    await snap(page, `${tag}-8-double-flight`);
    await hold(page, false);
    // Both at the crossing.
    await page.waitForFunction(() => {
      const d = window.__dynamite;
      const [a, b] = d.round.current;
      if (!a || !b || !a.alive || !b.alive) return false;
      const T = 0.28;
      const ax = a.x + a.vx * T;
      const bx = b.x + b.vx * T;
      if (Math.abs(ax - bx) > 0.5) return false;
      d.hold(true);
      return true;
    }, null, { timeout: 20_000, polling: 'raf' }).catch(() => problems.push(`${tag}: no crossing found`));
    await aim(page);
    await letGo(page);
    await hold(page, false);
    await page.waitForTimeout(330);
    await snap(page, `${tag}-8-double-blast`);
  } else problems.push(`${tag}: never reached a double`);
  // The finale: call the job done and take the crate.
  await page.waitForFunction(() => ['gap', 'telegraph', 'won', 'lost', 'settle'].includes(window.__dynamite.round.phase), null, { timeout: 30_000 });
  await page.evaluate(() => { window.__dynamite.round.setup.need = 0; });
  await page.waitForFunction(() => window.__dynamite.round.crate && window.__dynamite.round.phase === 'telegraph', null, { timeout: 60_000, polling: 'raf' });
  await page.waitForTimeout(500);
  await snap(page, `${tag}-9-crate-call`);
  await holdAtAge(page, 0.45);
  await snap(page, `${tag}-9-crate-flight`);
  await aim(page);
  await letGo(page);
  await hold(page, false);
  await page.waitForFunction(() => window.__dynamite.show.finale, null, { timeout: 20_000, polling: 'raf' });
  await page.waitForTimeout(260);
  await snap(page, `${tag}-9-crate-blast`);
  await page.waitForTimeout(1500);
  await snap(page, `${tag}-9-finale`);
  await page.waitForFunction(() => window.__dynamite.show.modal, null, { timeout: 30_000 });
  await page.waitForTimeout(700);
  await snap(page, `${tag}-10-result`);
  await ctx.close();
}

/** The front door and the very first round, as a new player meets them. */
async function first(way) {
  const { ctx, page, start } = await open('h1', way, { fresh: true });
  await page.waitForTimeout(1500);
  await snap(page, `title-${way}`);
  await start();
  await phase(page, 'flight');
  await holdAtAge(page, 0.3);
  await snap(page, `first-${way}-coach`);
  await aim(page);
  await page.waitForTimeout(100);
  await snap(page, `first-${way}-aim`);
  await letGo(page);
  await hold(page, false);
  await page.waitForTimeout(800);
  await page.evaluate(() => window.__demoDay.go('dynamite-street'));
  await page.waitForTimeout(400);
  await snap(page, `street-${way}`);
  await ctx.close();
}

/** Reduce motion: no hit-stop, slow motion, shake or flash. The hit still has to read. */
async function calm(way) {
  const { ctx, page, start } = await open('h1', way);
  await page.evaluate(() => { const a = window.__demoDay; a.save.settings.reducedMotion = true; a.applySettings(); });
  await start();
  await holdAtAge(page, 0.5);
  await aim(page);
  await letGo(page);
  await hold(page, false);
  await page.waitForFunction(() => window.__dynamite.round.streak > 0, null, { timeout: 20_000, polling: 'raf' });
  await page.waitForTimeout(140);
  await snap(page, `calm-${way}-blast`);
  await ctx.close();
}

for (const way of ways) {
  if (!process.env.SKIP_FIRST) await calm(way).catch((e) => problems.push(`calm ${way}: ${e.message}`));
  if (!process.env.SKIP_FIRST) await first(way).catch((e) => problems.push(`first ${way}: ${e.message}`));
  for (const id of ids) await tour(id, way).catch((e) => problems.push(`${id} ${way}: ${e.message}`));
}
await browser.close();
console.log(problems.length ? problems.join('\n') : 'no console errors');
