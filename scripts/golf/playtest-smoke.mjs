/* Playtest smoke: ?playtest and ?judge=plain stay out of normal play, and the record never leaves the page.
 *   Without them: no record, no "Playtest summary" in the pause menu, nothing new in storage, the lean on.
 *   With ?playtest: a thumb taps, asks and shoots on house 6; the record has the start, the ask, the
 *   answer and the shot; the pause menu shows the summary and the record on screen, with no file
 *   download and no request; storage holds nothing of it, and a reload starts a fresh, empty record.
 *   The tab plays on progress of its own: the browser's saved game is byte for byte as it was.
 *   With ?judge=plain as well: the same tap gets the verdict without the lean, and the record says so.
 *   In a fresh tab (no save): ?playtest opens houses 6, 8 and 10 straight away and nothing else past
 *   house 1; switching ?judge by editing the address keeps them open and lands back on the house
 *   being played; ?playtest=norecord opens them with no record and no summary; the same tab
 *   without ?playtest is back to the campaign order (house 1 only).
 * Requires `pnpm preview` (or SMOKE_URL). */
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const fail = (m) => { console.error(`FAIL: ${m}`); process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const PULSE = 'https://haveanapp-pulse-collect.vercel.app/p.js';
// A player's own saved game in this browser: a ?playtest page must leave it exactly as it is.
const OWN_SAVE = JSON.stringify({ version: 3, levels: {}, daily: {}, coached: true, campaign: { current: 'h6', reached: 9, houses: { h1: { done: true, shots: 3, bestIn: 3, stars: 2, found: [], bestChain: 4 } } } });
const LEAN = /Try (higher|lower|further|nearer|the (left|right) corner)|Wrong wall|You are close/;

async function open(query) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  const requests = [];
  const posts = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { requests.push(r.url()); if (r.postData()) posts.push(r.postData()); });
  await page.addInitScript(([own, tab]) => {
    // The browser's own game, and (under ?playtest) the tab's progress, which starts on house 6.
    if (!localStorage.getItem('demo-day:golf')) localStorage.setItem('demo-day:golf', own);
    if (!sessionStorage.getItem('demo-day:golf')) sessionStorage.setItem('demo-day:golf', tab);
  }, [OWN_SAVE, JSON.stringify({ version: 3, levels: {}, daily: {}, coached: true, campaign: { current: 'h6', reached: 9, houses: {} } })]);
  await page.goto(`${BASE}${query}`, { waitUntil: 'networkidle' });
  const start = async () => {
    // The front door is the courses: this run is about Classic, on the practice ground (a ?playtest page opens there anyway).
    await page.evaluate(() => window.__demoDay.go('classic-golf'));
    await page.locator('.dd-play').tap();
    await page.waitForFunction(() => window.__golf && window.__golf.caddie.ready, null, { timeout: 120_000 });
  };
  await start();
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (x, y) => { await touch('touchStart', x, y); await page.waitForTimeout(60); await touch('touchEnd'); await page.waitForTimeout(150); };
  const ask = async () => {
    await page.getByRole('button', { name: /caddie/i }).tap();
    await page.waitForFunction(() => !window.__golf.caddie.searching, null, { timeout: 120_000 });
    await page.waitForTimeout(100);
    return page.evaluate(() => { const c = document.querySelector('.dd-caption'); return c?.classList.contains('show') ? c.textContent : ''; });
  };
  const shoot = async () => {
    await page.evaluate(() => window.__golf.fire());
    await page.waitForFunction(() => (window.__golf.session.phase === 'aim' && (window.__golf.session.completed || window.__golf.session.failed || window.__golf.show.atTee)), null, { timeout: 180_000 });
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
  if (/playtest|"answer"|"entries"/i.test(JSON.stringify(after))) fail('?playtest wrote its record to storage');
  // The tab plays on progress of its own (it has just taken a shot); the browser's saved game is untouched.
  if (after.local['demo-day:golf'] !== OWN_SAVE || before.local['demo-day:golf'] !== OWN_SAVE) fail(`?playtest changed the browser's saved game: ${after.local['demo-day:golf']}`);
  if (after.session['demo-day:golf'] === before.session['demo-day:golf']) fail('?playtest did not keep its own progress in the tab');
  const buttons = await g.pauseButtons();
  if (buttons.some((b) => /save|download/i.test(b))) fail(`?playtest pause menu still offers a file: ${buttons.join(', ')}`);
  if (!buttons.some((b) => /^Playtest summary \(\d+\)$/.test(b))) fail(`?playtest pause menu: ${buttons.join(', ')}`);
  const sent = g.requests.length;
  let downloads = 0;
  g.page.on('download', () => downloads++);
  await g.page.getByRole('button', { name: /^Playtest summary/ }).tap();
  await g.page.waitForTimeout(400);
  const summary = await g.page.locator('.pt-summary').innerText();
  for (const want of ['Playtest summary', 'Condition: lean', 'Lean answers followed by an aim', 'Aim moved the way it said', 'Next action R / U / S / A / none', 'Asks per shot (median)', '1: in progress, 1 shot,', 'The record is never saved or sent']) {
    if (!summary.toLowerCase().includes(want.toLowerCase())) fail(`summary lacks "${want}": ${summary.slice(0, 300)}`);
  }
  await g.page.locator('.pt-record summary').tap();
  const record = JSON.parse(await g.page.locator('.pt-record pre').innerText());
  if (record.format !== 'foreman-golf-playtest/2' || record.entries.length !== log.entries.length) fail(`record on screen: ${JSON.stringify(record).slice(0, 200)}`);
  const ans = record.entries.find((e) => e.type === 'answer');
  const ask0 = record.entries.find((e) => e.type === 'ask');
  if (ans?.leanWould !== ans?.leanSaid || ask0?.face !== 'front' || !record.entries.find((e) => e.type === 'shot')?.face) fail(`record fields: ${JSON.stringify({ ans, ask0 })}`);
  if (process.env.SHOT) await g.page.screenshot({ path: process.env.SHOT, fullPage: false });
  await g.page.getByRole('button', { name: 'Back to the game' }).tap();
  await g.page.waitForTimeout(300);
  if (await g.page.locator('.pt-summary').count()) fail('the summary did not close');
  if (downloads) fail(`the summary downloaded ${downloads} file(s)`);
  const out = g.requests.slice(sent).filter((u) => !u.startsWith('blob:') && !u.startsWith('data:'));
  if (out.length) fail(`showing the summary sent requests: ${out.join(', ')}`);
  if (/playtest|"answer"|"entries"/i.test(JSON.stringify(await g.storage()))) fail('showing the summary wrote to storage');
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
  console.log(`  ?playtest: ${log?.entries.length} entries, summary and record on screen (${record.entries.length}), no file, no storage, no requests; reload: ${fresh}`);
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
  if (answer?.leanSaid !== false || !answer?.lean || answer.leanWould !== LEAN.test(leanVerdict)) fail(`plain record: ${JSON.stringify(answer)}`);
  const start = await g.page.evaluate(() => window.__golf.playtest.entries[0]);
  if (start.judge !== 'plain') fail(`plain record's start: ${JSON.stringify(start)}`);
  console.log(`  ?judge=plain: "${said}"`);
  if (g.errors.length) fail(`page errors: ${g.errors.join('; ')}`);
  await g.ctx.close();
}

// ---- house access in a fresh private tab
{
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const houses = async (query) => {
    await page.goto(`${BASE}${query}`, { waitUntil: 'networkidle' });
    // Without ?playtest the front door is the courses, and Classic is on the practice ground.
    if (!query) await page.evaluate(() => window.__demoDay.go('classic-golf'));
    await page.getByRole('button', { name: 'The Street' }).tap();
    await page.waitForSelector('.dd-rows');
    const rows = await page.locator('.dd-rows button').evaluateAll((b) => b.map((x) => (x.disabled ? '-' : x.querySelector('.dd-row-no').textContent)));
    return rows.filter((r) => r !== '-').join(',');
  };
  const want = '01,06,08,10';
  const lean = await houses('?playtest&pulse=ignore');
  if (lean !== want) fail(`?playtest in a fresh tab opens ${lean}, not ${want}`);
  await page.getByRole('button', { name: /^House 06/ }).tap();
  await page.waitForFunction(() => window.__golf && window.__golf.playtest && window.__golf.playtest.entries.length > 0, null, { timeout: 120_000 });
  const started = await page.evaluate(() => window.__golf.playtest.entries[0]);
  if (started.house !== 'h6' || started.caddie !== 'judge') fail(`House 06 under ?playtest started ${JSON.stringify(started)}`);
  // Switch condition by editing the address in the same tab.
  await page.goto(`${BASE}?playtest&judge=plain&pulse=ignore`, { waitUntil: 'networkidle' });
  const kicker = await page.locator('.dd-kicker').first().textContent();
  if (kicker !== 'House 06 of 10') fail(`after switching to plain the title is on "${kicker}"`);
  const plain = await houses('?playtest&judge=plain&pulse=ignore');
  if (plain !== want) fail(`after switching to plain, open: ${plain}`);
  const back = await houses('?playtest&pulse=ignore');
  if (back !== want) fail(`after switching back to lean, open: ${back}`);
  // A participant who declines: the same houses, no record, no summary.
  const declined = await houses('?playtest=norecord&pulse=ignore');
  if (declined !== want) fail(`?playtest=norecord opens ${declined}`);
  await page.getByRole('button', { name: /^House 08/ }).tap();
  await page.waitForFunction(() => window.__golf && window.__golf.caddie, null, { timeout: 120_000 });
  if (await page.evaluate(() => window.__golf.playtest) !== null) fail('?playtest=norecord keeps a record');
  await page.getByRole('button', { name: 'Pause' }).tap();
  await page.waitForTimeout(300);
  const pause = await page.locator('.sheet-actions button').allTextContents();
  if (pause.some((b) => /playtest/i.test(b))) fail(`?playtest=norecord pause menu: ${pause.join(', ')}`);
  const normal = await houses('');
  if (normal !== '01') fail(`without ?playtest the same tab opens ${normal}`);
  const save = await page.evaluate(() => JSON.parse(localStorage.getItem('demo-day:golf') ?? '{"campaign":{"reached":0}}').campaign);
  if (save.reached !== 0) fail(`?playtest wrote its houses into the save: ${JSON.stringify(save)}`);
  console.log(`  fresh tab: ?playtest opens ${lean}; plain ${plain}; back ${back}; norecord ${declined}, no record or summary; without ?playtest ${normal}; saved reached ${save.reached}`);
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await ctx.close();
}

await browser.close();
if (!process.exitCode) console.log('playtest smoke: ok');
