/* House in One smoke test: a headless iPhone plays it, off the Practice page, with real touches. Drags the
 * mark, pulls and lets go, calls a pull off, reads the house, starts it again, plays a shot out of
 * the book, then brings the house down in one and goes on to the next. Requires `pnpm preview`. */
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const OUT = process.env.OUT ?? '/tmp/shots';
const DEVICE = process.env.DEVICE ?? 'iPhone 13';
mkdirSync(OUT, { recursive: true });
const ONE = JSON.parse(readFileSync(new URL('../../tests/demolition-ones.json', import.meta.url), 'utf8')).h1.find((s) => s.club === 'sweep');
const fail = (m) => { console.error(`FAIL: ${m}`); process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices[DEVICE], deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const snap = (n) => page.screenshot({ path: `${OUT}/demolition-${n}.png` });
const cdp = await ctx.newCDPSession(page);
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const { width: W, height: H } = page.viewportSize();
/** One thumb, down at a point, through the rest, up at the last. */
const drag = async (...pts) => {
  await touch('touchStart', ...pts[0]);
  for (let k = 1; k < pts.length; k++)
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', pts[k - 1][0] + ((pts[k][0] - pts[k - 1][0]) * i) / 10, pts[k - 1][1] + ((pts[k][1] - pts[k - 1][1]) * i) / 10);
      await page.waitForTimeout(16);
    }
  await touch('touchEnd');
};
const state = () => page.evaluate(() => { const d = window.__demolition; return { swing: d.swing, shots: d.attempt.shots, busy: d.attempt.busy, down: d.attempt.down, strain: d.attempt.strain }; });
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('demo-day:golf')).demolition);
const quiet = () => page.waitForFunction(() => !window.__demolition.attempt.busy, null, { timeout: 60_000 });
const lawn = [W * 0.5, H * 0.7];

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.dd-play');
await page.getByRole('button', { name: 'Practice' }).tap();
await page.getByRole('button', { name: /^House in One/ }).tap();
await page.waitForSelector('.dd-title .dd-play');
await page.locator('.dd-play').tap();
await page.waitForSelector('.dm-clubs');
await page.waitForTimeout(800);
const at0 = (await state()).swing.mark;
await drag([W * 0.5, H * 0.4], [W * 0.5 - 70, H * 0.4 + 10]);
const at1 = (await state()).swing.mark;
if (!(at1.x < at0.x - 0.3)) fail(`dragging left did not move the mark left: ${JSON.stringify({ at0, at1 })}`);
await drag(lawn, [lawn[0], lawn[1] + 90], lawn);
if ((await state()).shots !== 0) fail('a pull pushed back up was still a shot');
await drag(lawn, [lawn[0] + 50, lawn[1] + 100]);
const hit = await state();
if (hit.shots !== 1) fail('letting go of a pull did not hit the shot');
if (!(hit.swing.bend > 0.2 && hit.swing.power > 0.4)) fail(`the pull was misread: ${JSON.stringify(hit.swing)}`);
await quiet();
await snap('one-shot-in');
const book = (await saved()).houses.h1.openers;
if (book.length !== 1) fail(`the first shot is not in the book: ${JSON.stringify(book)}`);
await page.getByRole('button', { name: /^Read/ }).tap();
await page.waitForTimeout(300);
await snap('read');
if (!(await page.locator('.dm-legend').isVisible())) fail('Read shows no legend');
await page.getByRole('button', { name: 'Start this house again' }).tap();
await page.waitForTimeout(500);
const again = await state();
if (again.shots !== 0 || again.strain !== 0) fail('Again did not put the house back up');
// The shot out of the book is the shot that went in it.
await page.getByRole('radio', { name: /^Drill/ }).tap();
await page.getByRole('button', { name: /^Read/ }).tap();
// Out of the read the gas tags go and the chalk comes up, on the next frame drawn.
const chalk = page.locator('.dm-chip:not(.gas)').first();
await chalk.waitFor({ timeout: 30_000 });
const chip = await chalk.boundingBox();
if (!chip) fail('no chalk on the wall');
else {
  await page.touchscreen.tap(chip.x + chip.width / 2, chip.y + chip.height / 2);
  const s = (await state()).swing;
  if (s.club !== 'blast' || Math.abs(s.power - book[0].power) > 1e-6 || Math.abs(s.mark.x - book[0].mark.x) > 1e-6) fail(`the chalked shot was not taken up: ${JSON.stringify(s)}`);
}
await page.evaluate((s) => { window.__demolition.aim(s); window.__demolition.hit(); }, ONE);
await page.waitForFunction(() => window.__demolition.attempt.down, null, { timeout: 60_000 });
// The stamp is up for a couple of seconds: read it as it appears, not after a screenshot.
const stamp = await (await page.waitForFunction(() => document.querySelector('.dd-stamp')?.textContent, null, { timeout: 60_000 })).jsonValue();
await snap('stamp');
if (!/HOUSE IN ONE/.test(stamp)) fail(`a one-shot was not called one: ${stamp}`);
await page.waitForSelector('.dm-aces');
await page.waitForTimeout(400);
await snap('result');
const after = await saved();
if (after.houses.h1.best !== 1 || after.houses.h1.aces.join() !== 'sweep' || after.reached !== 1) fail(`the save is wrong: ${JSON.stringify(after)}`);
await page.getByRole('button', { name: 'Next house' }).tap();
await page.waitForFunction(() => window.__demolition.attempt.shots === 0);
if ((await saved()).current !== 'h2') fail('Next house did not go to house 2');
await page.getByRole('button', { name: 'Pause' }).tap();
await page.getByRole('button', { name: 'All houses' }).tap();
await page.waitForSelector('.dd-rows');
await snap('houses');
if ((await page.locator('.dd-row:not(.locked)').count()) !== 2) fail('two houses should be open');
// Houses to its title to the Practice page, where the other games are.
await page.getByRole('button', { name: 'Back' }).tap();
await page.waitForSelector('.dd-title');
await page.getByRole('button', { name: 'Back' }).tap();
await page.getByRole('button', { name: /^Dynamite Golf/ }).tap();
await page.waitForFunction(() => /Tee off/.test(document.querySelector('.dd-play')?.textContent ?? ''));
if (errors.length) fail(`page errors: ${errors.join('; ')}`);
await browser.close();
if (!process.exitCode) console.log('demolition smoke: ok');
