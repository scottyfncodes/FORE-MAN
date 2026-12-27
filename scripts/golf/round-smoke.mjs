/* Round smoke test: a headless iPhone tees off a round of the street, brings the first house down
 * tapping on the beat, checks the bag and the combo carry to the second, leaves and resumes,
 * lets every stick go by until the bag is empty, and ends a daily round early. The world is stepped
 * by the script, so a slow software renderer does not matter. Requires `pnpm preview`. */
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
const snap = (n) => page.screenshot({ path: `${OUT}/round-${n}.png` });
const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('demo-day:golf')).dynamite);
/** Runs the house in play to its end, swinging on the beat or not at all. */
const run = (swing) => page.evaluate((swing) => {
  const d = window.__dynamite;
  for (let i = 0; i < 120 * 200 && !d.round.over; i++) {
    const p = d.plan();
    if (swing && p && p.age >= p.at - 0.001) d.round.swing({});
    d.round.step();
  }
}, swing);

await page.goto(BASE, { waitUntil: 'networkidle' });
// The front door is Demolition Golf now: this run is about Dynamite Golf, one link away.
const lobby = async () => {
  await page.waitForSelector('.dd-play');
  await page.getByRole('button', { name: 'Dynamite Golf' }).tap();
  await page.waitForSelector('.dd-play');
};
await lobby();
await snap('title');
await page.locator('.dd-play').tap();
await page.waitForSelector('.dy-tee');
await snap('sign');
await run(true);
await page.waitForFunction(() => /House 2 of 10/.test(document.querySelector('.dy-tee')?.textContent ?? ''), null, { timeout: 40_000 });
const one = (await saved()).street;
const carried = await page.evaluate(() => ({ left: window.__dynamite.round.left, combo: window.__dynamite.round.combo }));
const off = one.card[0].used - (one.card[0].crate ? 1 : 0) - 3;
if (one.card.length !== 1 || carried.left !== 8 - off) fail(`the bag did not carry: ${JSON.stringify({ one, carried })}`);
if (carried.combo !== one.combo || carried.combo < 1) fail(`the combo did not carry: ${JSON.stringify(carried)}`);
await page.getByRole('button', { name: 'Pause' }).tap();
await page.getByRole('button', { name: 'Home' }).tap();
await page.reload({ waitUntil: 'networkidle' });
await lobby();
if (!/Resume/.test((await page.locator('.dd-play').textContent()) ?? '')) fail('the round did not resume after a reload');
await snap('resume');
await page.locator('.dd-play').tap();
await page.waitForSelector('.dy-tee');
await run(false);
await page.waitForSelector('.dy-scorecard', { timeout: 40_000 });
await page.waitForTimeout(400);
await snap('card');
const after = await saved();
if (after.street || after.best?.houses !== 1) fail(`the round did not end in the save: ${JSON.stringify(after)}`);
await page.getByRole('button', { name: 'Home' }).tap();
await page.getByRole('button', { name: 'Daily round' }).tap();
await page.waitForFunction(() => /of 5/.test(document.querySelector('.dy-tee')?.textContent ?? ''));
await page.getByRole('button', { name: 'Pause' }).tap();
await page.getByRole('button', { name: 'End the round' }).tap();
await page.getByRole('button', { name: 'Sure? Tap again to end it' }).tap();
await page.waitForSelector('.dy-scorecard');
if ((await saved()).daily) fail('the daily round is still under way after it was ended');
if (errors.length) fail(`page errors: ${errors.slice(0, 3).join(' | ')}`);
if (!process.exitCode) console.log('Round smoke run passed.');
await browser.close();
