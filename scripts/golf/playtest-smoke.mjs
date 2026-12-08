/* Playtest smoke: ?playtest and ?judge=plain stay out of normal play, and the record never leaves the page.
 *   Without them: no record, no "Save playtest log" in the pause menu, nothing new in storage, the lean on.
 *   With ?playtest: a thumb taps, asks and shoots on house 6; the record has the start, the ask, the
 *   answer and the shot; the pause menu saves it as a JSON download; storage holds nothing of it, no
 *   request carries it or goes out when it is saved, and a reload starts a fresh, empty record.
 *   With ?judge=plain as well: the same tap gets the verdict without the lean, and the record says so.
 * Requires `pnpm preview` (or SMOKE_URL). */
import { readFileSync } from 'node:fs';
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FOREMAN/';
const fail = (m) => { console.error(`FAIL: ${m}`); process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const PULSE = 'https://haveanapp-pulse-collect.vercel.app/p.js';
const LEAN = /Try (higher|lower|further|nearer|the (left|right) corner)|Wrong wall|You are close/;

async function open(query) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  const requests = [];
  const posts = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { requests.push(r.url()); if (r.postData()) posts.push(r.postData()); });
  await page.addInitScript(() => { if (!localStorage.getItem('demo-day:golf')) localStorage.setItem('demo-day:golf', JSON.stringify({ version: 3, levels: {}, daily: {}, coached: true, campaign: { current: 'h6', reached: 9, houses: {} } })); });
  await page.goto(`${BASE}${query}`, { waitUntil: 'networkidle' });
  const start = async () => {
    await page.locator('.dd-play').tap();
    await page.waitForFunction(() => window.__golf && window.__golf.caddie.ready, null, { timeout: 120_000 });
  };
  await start();
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (x, y) => { await touch('touchStart', x, y); await page.waitForTimeout(60); await touch('touchEnd'); await page.waitForTimeout(150); };
  const ask = async () => {
    await page.getByRole('button', { name: /caddie/i }).tap();
    await page.waitForFunction(() => !window.__golf.caddie.searching, null, { timeout: 30_000 });
    await page.waitForTimeout(100);
    return page.evaluate(() => { const c = document.querySelector('.dd-caption'); return c?.classList.contains('show') ? c.textContent : ''; });
  };
  const shoot = async () => {
    await page.evaluate(() => window.__golf.fire());
    await page.waitForFunction(() => window.__golf.session.phase === 'aim', null, { timeout: 60_000 });
  };
  const storage = () => page.evaluate(() => {
    const all = (s) => Object.fromEntries(Array.from({ length: s.length }, (_, i) => [s.key(i), s.getItem(s.key(i))]));
    return { local: all(localStorage), session: all(sessionStorage) };
  });
  const pauseButtons = async () => {
    await page.getByRole('button', { name: 'Pause' }).tap();
    await page.waitForTimeout(300);
    const names = await page.locator('.sheet-actions button').allTextContents();
    return names;
  };
  return { ctx, page, errors, requests, posts, tap, ask, shoot, storage, pauseButtons, start };
}

// The spot both runs tap, in the middle of house 6's front wall, low: a verdict with a lean.
const SPOT = [150, 330];

// ---- normal play
let leanVerdict = '';
{
  const g = await open('');
  await g.tap(...SPOT);
  leanVerdict = await g.ask();
  await g.shoot();
  if (await g.page.evaluate(() => window.__golf.playtest) !== null) fail('normal play keeps a playtest record');
  const st = JSON.stringify(await g.storage());
  if (/playtest|"answer"|"entries"/i.test(st)) fail(`normal play wrote playtest data to storage: ${st.slice(0, 200)}`);
  const buttons = await g.pauseButtons();
  if (buttons.some((b) => /playtest/i.test(b))) fail(`normal play offers ${buttons.join(', ')}`);
  console.log(`  normal: no record, pause menu ${buttons.join(' / ')}; verdict "${leanVerdict}"`);
  if (g.errors.length) fail(`page errors: ${g.errors.join('; ')}`);
  await g.ctx.close();
}

// ---- ?playtest
{
  const g = await open('?playtest');
  const before = await g.storage();
  await g.tap(...SPOT);
  const said = await g.ask();
  if (said !== leanVerdict) fail(`?playtest changed the verdict: "${said}" against "${leanVerdict}"`);
  await g.shoot();
  const log = await g.page.evaluate(() => window.__golf.playtest && { judge: window.__golf.playtest.judge, entries: window.__golf.playtest.entries });
  if (!log) fail('?playtest keeps no record');
  else {
    const types = log.entries.map((e) => e.type).join(',');
    if (types !== 'start,ask,answer,shot') fail(`record: ${types}`);
    const answer = log.entries.find((e) => e.type === 'answer');
    if (answer?.said !== said) fail(`record has "${answer?.said}" where the caddie said "${said}"`);
    if (!answer?.lean || answer.leanSaid !== LEAN.test(said)) fail(`record's lean ${JSON.stringify(answer?.lean)} / leanSaid ${answer?.leanSaid} against "${said}"`);
    const shot = log.entries.find((e) => e.type === 'shot');
    if (!shot || shot.asks !== 1 || shot.shot !== 1 || !Array.isArray(shot.roof)) fail(`record's shot: ${JSON.stringify(shot)}`);
    if (log.judge !== 'lean') fail(`record's judge: ${log.judge}`);
  }
  const after = await g.storage();
  if (JSON.stringify(after.session) !== JSON.stringify(before.session) || /playtest|"answer"|"entries"/i.test(JSON.stringify(after))) fail('?playtest wrote to storage');
  const buttons = await g.pauseButtons();
  const save = buttons.find((b) => /^Save playtest log/.test(b));
  if (!save) fail(`?playtest pause menu: ${buttons.join(', ')}`);
  const sent = g.requests.length;
  const [download] = await Promise.all([g.page.waitForEvent('download'), g.page.getByRole('button', { name: /^Save playtest log/ }).tap()]);
  const file = JSON.parse(readFileSync(await download.path(), 'utf8'));
  if (file.format !== 'foreman-golf-playtest/1' || file.entries.length !== log.entries.length) fail(`saved file: ${JSON.stringify(file).slice(0, 200)}`);
  if (!/^foreman-playtest-.*\.json$/.test(download.suggestedFilename())) fail(`saved as ${download.suggestedFilename()}`);
  const out = g.requests.slice(sent).filter((u) => !u.startsWith('blob:'));
  if (out.length) fail(`saving sent requests: ${out.join(', ')}`);
  // The only thing fetched from elsewhere is the site's analytics script (index.html; it stays quiet under automation).
  const offsite = g.requests.filter((u) => !u.startsWith(new URL(BASE).origin) && !u.startsWith('blob:') && !u.startsWith('data:') && u !== PULSE);
  if (offsite.length) fail(`requests off the site: ${offsite.join(', ')}`);
  const posts = g.posts.filter((p) => /entries|answer|said/.test(p));
  if (posts.length) fail(`a request carried the record: ${posts[0].slice(0, 200)}`);
  // A reload: a new, empty record (nothing was kept anywhere to come back from).
  await g.page.reload({ waitUntil: 'networkidle' });
  await g.start();
  const fresh = await g.page.evaluate(() => window.__golf.playtest.entries.map((e) => e.type).join(','));
  if (fresh !== 'start') fail(`after a reload the record holds ${fresh}`);
  console.log(`  ?playtest: ${log?.entries.length} entries, saved as ${download.suggestedFilename()} (${file.entries.length}), no storage, no requests; reload: ${fresh}`);
  if (g.errors.length) fail(`page errors: ${g.errors.join('; ')}`);
  await g.ctx.close();
}

// ---- ?playtest&judge=plain
{
  const g = await open('?playtest&judge=plain');
  await g.tap(...SPOT);
  const said = await g.ask();
  if (LEAN.test(said)) fail(`?judge=plain still leans: "${said}"`);
  if (!leanVerdict.startsWith(said)) fail(`?judge=plain verdict "${said}" is not the leaning one without its lean ("${leanVerdict}")`);
  const answer = await g.page.evaluate(() => window.__golf.playtest.entries.find((e) => e.type === 'answer'));
  if (answer?.leanSaid !== false || !answer?.lean) fail(`plain record: ${JSON.stringify(answer)}`);
  const start = await g.page.evaluate(() => window.__golf.playtest.entries[0]);
  if (start.judge !== 'plain') fail(`plain record's start: ${JSON.stringify(start)}`);
  console.log(`  ?judge=plain: "${said}"`);
  if (g.errors.length) fail(`page errors: ${g.errors.join('; ')}`);
  await g.ctx.close();
}

await browser.close();
if (!process.exitCode) console.log('playtest smoke: ok');
