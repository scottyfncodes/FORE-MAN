/* Course smoke test: a headless iPhone tees off from the front door, plays the Short Course to a
 * signed card (a hole in one, a hole left half way and picked up again after a reload, a ball picked
 * up at double par), asks the caddie, then plays a hole on its own and opens the daily round.
 * The world is stepped by the script, so a slow software renderer does not matter. Requires
 * `pnpm preview`. */
import { mkdirSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const OUT = process.env.OUT ?? '/tmp/shots';
const DEVICE = process.env.DEVICE ?? 'iPhone 13';
mkdirSync(OUT, { recursive: true });
const fail = (m) => { console.error(`FAIL: ${m}`); process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices[DEVICE], deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const snap = (n) => page.screenshot({ path: `${OUT}/course-${n}.png` });
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('demo-day:golf')).golf);
const card = () => page.locator('.dd-card').textContent();
/** One stroke at a crack (or out into the desert), run until the next can be played. */
const stroke = (wide = false) => page.evaluate((wide) => {
  const g = window.__golf;
  const s = g.session;
  const t = s.world.parts.filter((p) => p.fault !== undefined && p.state === 0).sort((a, b) => a.y - b.y);
  const at = t[Math.floor(t.length / 2)] ?? s.world.parts.find((p) => p.kind === 'brick' && p.state === 0);
  if (wide) g.aimAt(-60, 0.5, -20, 1);
  else g.aimAt(at.x, at.y, at.z, 1);
  g.fire(0);
  for (let i = 0; i < 120 * 25 && s.phase === 'flight'; i++) s.step();
  return s.world.standing();
}, wide);
/** Takes the house down by hand, as the next stroke would. */
const flatten = () => page.evaluate(() => {
  const g = window.__golf;
  const s = g.session;
  const p = s.world.parts.find((q) => q.kind === 'brick' && q.wall === 'front' && q.state === 0);
  g.aimAt(p.x, p.y, p.z, 1);
  g.fire(0);
  for (const q of s.world.parts) if (q.house && q.kind === 'brick' && q.y < 1.2) s.world.condemned.set(q.id, 0);
  for (let i = 0; i < 120 * 25 && !s.completed; i++) s.step();
});
const ready = () => page.waitForFunction(() => window.__golf?.session?.phase === 'aim' && !window.__golf.session.completed && !window.__golf.session.failed);
const result = async () => {
  await page.waitForSelector('.gh-done', { timeout: 60_000 });
  await page.waitForTimeout(350);
  return (await page.locator('.gh-done').textContent()) ?? '';
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.dd-play');
if (!/Demolition Golf/.test((await page.locator('.dd-tagline').textContent()) ?? '')) fail('the front door is not golf');
await snap('title');
await page.locator('.dd-play').tap();
await page.waitForSelector('.dy-tee');
await ready();
await snap('tee');

// Hole one, in one.
await flatten();
await page.waitForSelector('.gh-stamp', { timeout: 60_000 });
await snap('stamp');
let text = await result();
await snap('ace');
if (!/Hole in one/.test(text) || !/\u22122/.test(text)) fail(`a hole in one was not called: ${text}`);
if ((await saved()).aces !== 1) fail('the ace was not kept');
await page.locator('.gh-done .btn.primary').tap();

// Hole two: one stroke, the caddie, then away and back.
await page.waitForFunction(() => window.__golf?.hole?.id === 's2');
await ready();
const left = await stroke();
if (!(left < 1)) fail('a stroke at a crack did nothing');
await page.waitForTimeout(400);
if (!/Stroke 2/.test((await card()) ?? '')) fail(`the card does not count strokes: ${await card()}`);
await page.getByRole('button', { name: /caddie/i }).first().tap();
await page.waitForFunction(() => /yellow/.test(document.querySelector('.dd-caption')?.textContent ?? ''), null, { timeout: 30_000 }).catch(() => fail('the caddie said nothing'));
await snap('caddie');
await page.getByRole('button', { name: 'Pause' }).tap();
await page.waitForSelector('.dy-scorecard');
await page.waitForTimeout(350);
await snap('pause');
await page.getByRole('button', { name: 'Home' }).tap();
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.dd-play');
if (!/Resume/.test((await page.locator('.dd-play').textContent()) ?? '')) fail('the round did not resume after a reload');
await snap('resume');
await page.locator('.dd-play').tap();
await ready();
const back = await page.evaluate(() => ({ used: window.__golf.session.shotsUsed, up: window.__golf.session.world.standing(), hole: window.__golf.hole.id }));
if (back.used !== 1 || back.hole !== 's2' || Math.abs(back.up - left) > 0.02) fail(`the hole did not come back as it was left: ${JSON.stringify({ back, left })}`);
await flatten();
text = await result();
if (!/Eagle|Birdie/.test(text)) fail(`two strokes were not under par: ${text}`);
await page.locator('.gh-done .btn.primary').tap();

// Hole three: every ball into the desert.
await page.waitForFunction(() => window.__golf?.hole?.id === 's3');
await ready();
for (let i = 0; i < 12 && !(await page.evaluate(() => window.__golf.session.failed)); i++) await stroke(true);
text = await result();
await snap('picked-up');
if (!/Picked up/.test(text)) fail(`the ball was not picked up at double par: ${text}`);
await page.getByRole('button', { name: 'Sign the card' }).tap();
await page.waitForSelector('.dy-round-done');
await page.waitForTimeout(400);
await snap('card');
const over = await saved();
if (over.rounds.short || over.best.short?.card.length !== 3) fail(`the card was not kept: ${JSON.stringify(over)}`);
await page.getByRole('button', { name: 'Courses' }).tap();
await page.waitForSelector('.gc-course');
await page.waitForTimeout(500);
await snap('courses');

// One hole on its own, from the course page.
await page.locator('.gc-course', { hasText: 'Boomtown' }).tap();
await page.waitForTimeout(500);
await snap('course');
await page.locator('.dd-row').first().tap();
await page.waitForFunction(() => window.__golf?.hole?.id === 'b1' && !window.__golf.round);
await ready();
await flatten();
text = await result();
if (!/Play it again/.test(text)) fail(`a single hole does not offer another go: ${text}`);
if ((await saved()).rounds.boomtown) fail('playing one hole started a round');

// The daily round, and what became of the other games.
await page.evaluate(() => window.__demoDay.go('title'));
await page.getByRole('button', { name: 'Daily round' }).tap();
await page.waitForFunction(() => /of 3/.test(document.querySelector('.dy-tee')?.textContent ?? ''));
await page.evaluate(() => window.__demoDay.go('title'));
await page.getByRole('button', { name: 'Practice' }).tap();
await page.locator('.dd-row', { hasText: 'Dynamite Golf' }).tap();
await page.waitForFunction(() => /Dynamite Golf/.test(document.querySelector('.dd-tagline')?.textContent ?? ''));
if (errors.length) fail(errors.join('\n'));
await browser.close();
if (!process.exitCode) console.log('course smoke: ok');
