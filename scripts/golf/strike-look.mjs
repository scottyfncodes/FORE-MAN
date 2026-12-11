/* Phone screenshots of the strike and the payoff (`pnpm build && pnpm preview`, then
 *   node scripts/golf/strike-look.mjs [h1,h7]
 * For each house: aiming (a real touch and pull, the beat closing in on the band), mid-flight,
 * impact (the front wall solid), the collapse camera and the finale, playing the recorded par line
 * struck pure. Then the same aim struck pure and struck late, side by side. Writes OUT (default
 * /tmp/shots/strike) and prints the console errors and the frame times it saw. */
import { mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const OUT = process.env.OUT ?? '/tmp/shots/strike';
const SCALE = Number(process.env.SCALE ?? 2);
const ids = (process.argv[2] ?? 'h1,h7').split(',');
const par = JSON.parse(readFileSync(new URL('../../tests/golf-par.json', import.meta.url), 'utf8'));
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = [];

async function open(id) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: SCALE });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${id} pageerror: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${id} console.${m.type()}: ${m.text()}`); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__demoDay, null, { timeout: 60_000 });
  await page.evaluate(() => { const a = window.__demoDay; a.golf.data.campaign.reached = 9; a.golf.data.coached = true; });
  await page.evaluate((id) => window.__demoDay.go('golf', { id }), id);
  await page.waitForFunction(() => window.__golf?.session, null, { timeout: 30_000 });
  await page.waitForTimeout(2500);
  return { ctx, page };
}

/** Where a world point shows on the screen (CSS px). */
const screenOf = (page, p) => page.evaluate(({ x, y, z }) => {
  const g = window.__golf;
  const c = g.renderer.camera;
  const v = { x, y, z };
  const e = c.matrixWorldInverse.elements;
  const q = c.projectionMatrix.elements;
  const cx = e[0] * v.x + e[4] * v.y + e[8] * v.z + e[12];
  const cy = e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13];
  const cz = e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14];
  const cw = e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15];
  const px = q[0] * cx + q[4] * cy + q[8] * cz + q[12] * cw;
  const py = q[1] * cx + q[5] * cy + q[9] * cz + q[13] * cw;
  const pw = q[3] * cx + q[7] * cy + q[11] * cz + q[15] * cw;
  const r = g.renderer.renderer.domElement.getBoundingClientRect();
  return { x: r.left + ((px / pw + 1) / 2) * r.width, y: r.top + ((1 - py / pw) / 2) * r.height };
}, p);

const snap = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` });
const settle = (page) => page.waitForFunction(() => window.__golf.session.phase === 'aim', null, { timeout: 120_000 });
/** Stops time the frame the ball reaches the front wall (or anything before it), for a frame-exact shot. */
const holdAtWall = (page, front) => page.waitForFunction((front) => {
  const g = window.__golf;
  const w = g.session.world;
  const at = w.balls.some((b) => b.alive && b.z < front + 0.45) || w.balls.every((b) => !b.alive);
  if (at) g.hold(true);
  return at;
}, front, { timeout: 20_000, polling: 'raf' });
const release = (page) => page.evaluate(() => window.__golf.hold(false));

async function house(id) {
  const { ctx, page } = await open(id);
  const front = await page.evaluate(() => window.__golf.session.world.info.interior.maxZ);
  const [x, y, z] = par[id][0];
  // Aiming: touch where the first par shot goes, pull back, and catch the beat closing on the band.
  const at = await screenOf(page, { x, y, z });
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + 70, { steps: 4 });
  await page.mouse.move(at.x, at.y + 150, { steps: 6 });
  await page.waitForTimeout(700);
  await snap(page, `${id}-1-aim`);
  // Let go of nothing: slide back up to cancel, so the shot itself is the recorded pure one.
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const t0 = Date.now();
  for (let k = 0; k < par[id].length; k++) {
    const [px, py, pz] = par[id][k];
    if (await page.evaluate(() => window.__golf.session.completed)) break;
    await page.evaluate(([x, y, z]) => { const g = window.__golf; g.aimAt(x, y, z, 1); g.fire(0); }, [px, py, pz]);
    if (k === 0) {
      await page.waitForTimeout(260);
      await snap(page, `${id}-2-flight`);
      await holdAtWall(page, front);
      await page.waitForTimeout(400);
      await snap(page, `${id}-3-impact`);
      await release(page);
    }
    // The collapse camera, the first time it moves in.
    const cam = await page.waitForFunction(() => window.__golf.show.collapse, null, { timeout: 6000 }).then(() => true, () => false);
    if (cam && !(await page.evaluate(() => window.__golf.show.finale))) {
      await page.waitForTimeout(650);
      await snap(page, `${id}-4-collapse-${k + 1}`);
    }
    await settle(page);
    await page.waitForFunction(() => window.__golf.show.atTee || window.__golf.show.finale, null, { timeout: 20_000 }).catch(() => problems.push(`${id}: camera never came back to the tee`));
  }
  if (await page.waitForFunction(() => window.__golf.show.finale, null, { timeout: 8000 }).then(() => true, () => false)) {
    await page.waitForTimeout(2400);
    await snap(page, `${id}-5-finale`);
    // Settled: the stamp goes up over what is left.
    await page.waitForSelector('.dd-stamp', { timeout: 20_000 }).catch(() => problems.push(`${id}: the finale never settled`));
    await page.waitForTimeout(250);
    await snap(page, `${id}-5-finale-down`);
    await page.waitForSelector('.dd-stars', { timeout: 20_000 }).catch(() => problems.push(`${id}: no result card after the finale`));
    await page.waitForTimeout(3200);
    await snap(page, `${id}-6-card`);
  } else problems.push(`${id}: no finale`);
  console.log(`  ${id}: ${((Date.now() - t0) / 1000).toFixed(1)} s from first shot to card`);
  await ctx.close();
}

/** The same aim struck pure and struck late: the frame the ball reaches the wall, and the hole it leaves. */
async function pair(id, late) {
  const frames = { hit: [], after: [] };
  for (const strike of [0, late]) {
    const { ctx, page } = await open(id);
    const front = await page.evaluate(() => window.__golf.session.world.info.interior.maxZ + 0.3);
    // A plain brick left of the door, chest high: no window, no gas, so the hole is the strike's alone.
    const t = await page.evaluate(() => {
      const w = window.__golf.session.world;
      const b = w.parts.filter((p) => p.house && p.kind === 'brick' && p.wall === 'front' && !p.volatile).sort((a, b) => Math.hypot(a.x + 1.35, a.y - 1.5) - Math.hypot(b.x + 1.35, b.y - 1.5))[0];
      return { x: b.x, y: b.y, z: b.z + 0.15 };
    });
    await page.evaluate(({ t, s }) => { const g = window.__golf; g.aimAt(t.x, t.y, t.z, 1); g.fire(s); }, { t, s: strike });
    await holdAtWall(page, front - 0.3);
    await page.waitForTimeout(400);
    const tag = strike === 0 ? 'pure' : 'late';
    await snap(page, `${id}-strike-${tag}-hit`);
    frames.hit.push([`${OUT}/${id}-strike-${tag}-hit.png`, await screenOf(page, t)]);
    await release(page);
    await page.waitForFunction(() => window.__golf.session.phase === 'aim', null, { timeout: 60_000 });
    await page.waitForTimeout(1200);
    await snap(page, `${id}-strike-${tag}-after`);
    frames.after.push([`${OUT}/${id}-strike-${tag}-after.png`, await screenOf(page, t)]);
    await ctx.close();
  }
  for (const k of ['hit', 'after']) {
    execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
a, b, out, ax, ay, bx, by, sc = sys.argv[1:9]
A, B = Image.open(a).convert('RGB'), Image.open(b).convert('RGB')
s = float(sc)
for im, x, y in ((A, float(ax), float(ay)), (B, float(bx), float(by))):
    d = ImageDraw.Draw(im)
    r = 11 * s
    d.ellipse((x * s - r, y * s - r, x * s + r, y * s + r), outline=(34, 27, 20), width=int(4 * s))
    d.ellipse((x * s - r, y * s - r, x * s + r, y * s + r), outline=(242, 183, 5), width=int(2 * s))
from PIL import ImageFont
cap = int(30 * s)
o = Image.new('RGB', (A.width + B.width + 24, A.height + cap), (34, 27, 20))
o.paste(A, (0, cap)); o.paste(B, (A.width + 24, cap))
d = ImageDraw.Draw(o)
f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', int(14 * s))
for x0, w, t in ((0, A.width, sys.argv[9]), (A.width + 24, B.width, sys.argv[10])):
    d.text((x0 + w / 2, cap / 2), t, font=f, fill=(251, 246, 236), anchor='mm')
o.save(out)`, frames[k][0][0], frames[k][1][0], `${OUT}/${id}-strike-pair-${k}.png`, String(frames[k][0][1].x), String(frames[k][0][1].y), String(frames[k][1][1].x), String(frames[k][1][1].y), String(SCALE), 'PURE: let go on the beat', `LATE: let go ${Math.round(late * 550)} ms after it`]);
  }
}

for (const id of ids) await house(id);
await pair(process.env.PAIR ?? ids[0], Number(process.env.LATE ?? 0.55));
await browser.close();
console.log(problems.length ? `problems:\n  ${problems.join('\n  ')}` : 'console clean');
