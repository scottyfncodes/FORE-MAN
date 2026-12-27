/* Caddie touch smoke: a headless iPhone (touch events, as a thumb sends them) plays the judging
 * and explaining caddie the way a player would: tap a spot, let go, ask; move off it; arm a
 * power-up; ask while aiming somewhere else; hear which way to go; get stuck and get nudged. Requires `pnpm preview` (or SMOKE_URL). */
import { chromium, devices } from '@playwright/test';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const fail = (m) => { console.error(`FAIL: ${m}`); process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

/** Longest wait for a shot to play out. It is some 270 drawn frames on a big house, and a slow CI runner has needed over three minutes for them. */
const SETTLE = 480_000;

async function open(house) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript((id) => localStorage.setItem('demo-day:golf', JSON.stringify({ version: 3, levels: {}, daily: {}, coached: true, campaign: { current: id, reached: 9, houses: {} } })), house);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // The front door is the courses: this run is about Classic, on the practice ground.
  await page.evaluate(() => window.__demoDay.go('classic-golf'));
  await page.locator('.dd-play').tap();
  await page.waitForFunction(() => window.__golf);
  await page.waitForFunction(() => window.__golf.caddie.ready, null, { timeout: 120_000 });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  /** A thumb on the glass and off again, no pull: aims there, shoots nothing. */
  // A touch counts once the camera is home at the tee, as it does for a player.
  const tap = async (x, y) => { await page.waitForFunction(() => !window.__golf?.show || window.__golf.show.atTee, null, { timeout: 120_000 }); await touch('touchStart', x, y); await page.waitForTimeout(60); await touch('touchEnd'); await page.waitForTimeout(150); };
  const caption = () => page.evaluate(() => { const c = document.querySelector('.dd-caption'); return c?.classList.contains('show') ? c.textContent : ''; });
  const shots = () => page.evaluate(() => window.__golf.session.shotsUsed);
  /** Asks with the on-screen button and waits for the caddie to finish thinking. */
  const ask = async () => {
    await page.getByRole('button', { name: /caddie/i }).tap();
    await page.waitForFunction(() => !window.__golf.caddie.searching, null, { timeout: 120_000 });
    await page.waitForTimeout(100);
    return caption();
  };
  return { ctx, page, errors, touch, tap, caption, shots, ask };
}

// ---- judge (house 6)
{
  const g = await open('h6');
  const nothing = await g.ask();
  if (!/^Tap the spot you would hit, then ask me\./.test(nothing)) fail(`judge, nothing lined up: ${nothing}`);
  await g.tap(150, 300);
  const verdict = await g.ask();
  if (!verdict || /^Tap the spot|^Let me see/.test(verdict)) fail(`judge after a tap: no verdict (${verdict})`);
  if (await g.shots()) fail('a tap and an ask fired a shot');
  console.log(`  h6 tap then ask: "${verdict}"`);
  // The verdict is about that shot: aim somewhere else and it comes down.
  await g.tap(250, 260);
  if (await g.caption() === verdict) fail('the verdict stayed up after the aim moved');
  // Asked about one spot, moved before the answer: the answer is about where the shot is now.
  await g.tap(150, 300);
  await g.page.evaluate(() => { window.__golf.askCaddie(); window.__golf.aimAt(1.5, 2.2, 0, 0.9); });
  await g.page.waitForFunction(() => !window.__golf.caddie.searching, null, { timeout: 120_000 });
  await g.page.waitForTimeout(100);
  const moved = await g.caption();
  const direct = await g.ask();
  if (moved !== direct) fail(`asked, then moved: answered "${moved}", the shot lined up reads "${direct}"`);
  if (moved === verdict) fail('asked, then moved: the two spots read the same, so this proves nothing');
  // A power-up changes the shot: the verdict comes down, and asking reads the armed shot.
  await g.page.evaluate(() => { const s = window.__golf.session; s.powerups.drive = 1; });
  await g.page.evaluate(() => window.__golf.togglePowerup('drive'));
  await g.page.waitForTimeout(150);
  if (await g.caption() === direct) fail('the verdict stayed up after arming Drive');
  const armed = await g.ask();
  if (!armed || /^Tap the spot/.test(armed)) fail(`judge with Drive armed: ${armed}`);
  // Pull back and let go still shoots.
  await g.touch('touchStart', 150, 300);
  for (let k = 1; k <= 10; k++) { await g.touch('touchMove', 150, 300 + k * 25); await g.page.waitForTimeout(30); }
  await g.touch('touchEnd');
  await g.page.waitForTimeout(400);
  if ((await g.shots()) !== 1) fail('pull back and let go did not shoot');
  console.log(`  h6: nothing lined up, tap then ask, move, ask then move, Drive, pull to shoot: ok`);
  if (g.errors.length) fail(`page errors: ${g.errors.slice(0, 3).join(' | ')}`);
  await g.ctx.close();
}

// ---- judge, leaning and stuck (house 8): the verdict says which way the best spot lies; two shots
// with no roof down bring the nudge to ask; a retry starts unstuck
{
  const g = await open('h8');
  const roof = () => g.page.evaluate(() => window.__golf.session.world.roofSections().down);
  const LEAN = /(Try (higher|lower|further left|further right|nearer the front|further back)(, and (further left|further right|nearer the front|further back))?\.|You are close\.|Wrong wall\. Try the (front|back|left|right) one\.|Try the (left|right) corner(, and (higher|lower))?\.)$/;
  // A tap low on the lawn side of the front wall, then ask: a verdict, then a lean (or a keep).
  await g.tap(60, 420);
  const first = await g.ask();
  if (!LEAN.test(first) && !/I would not change it\.$/.test(first)) fail(`judge, tap then ask: no lean (${first})`);
  if (/yellow|Here is a start|Look (low|halfway|high)/i.test(first) || (await g.page.evaluate(() => window.__golf.caddie.weak.length))) fail(`judge lit or named a spot: ${first}`);
  if (await g.shots()) fail('judge: asking fired a shot');
  console.log(`  h8 tap then ask: "${first}"`);
  /** A soft shot into the lawn short of the house: a shot that brings no roof down. */
  const whiff = async () => {
    // A shot is taken once the camera is home; then only until the shot is over, so the caddie's
    // after-shot line is still up when it is read.
    await g.page.waitForFunction(() => (window.__golf.session.phase === 'aim' && (window.__golf.session.completed || window.__golf.session.failed || window.__golf.show.atTee)), null, { timeout: SETTLE });
    await g.page.evaluate(() => { window.__golf.aimAt(0, 0.12, 5, 0.15); window.__golf.fire(); });
    await g.page.waitForFunction(() => window.__golf.session.phase === 'aim', null, { timeout: SETTLE });
  };
  await whiff();
  if ((await g.page.evaluate(() => window.__golf.caddie.stuck)) !== 1) fail('one whiff: not counted');
  await whiff();
  if (await roof()) fail('the whiffs brought roof down, so this proves nothing');
  await g.page.waitForTimeout(2000);
  const nudge = await g.caption();
  if (nudge !== 'Two for nothing. Ask me before the next one.') fail(`two whiffs: no nudge (${nudge})`);
  await g.page.waitForFunction(() => window.__golf.caddie.ready, null, { timeout: 120_000 });
  await g.tap(60, 420);
  const stuck = await g.ask();
  if (!LEAN.test(stuck) && !/I would not change it\.$/.test(stuck)) fail(`stuck, tap then ask: no lean (${stuck})`);
  if ((await g.shots()) !== 2) fail('stuck: asking fired a shot');
  console.log(`  h8 stuck, tap then ask: "${stuck}"`);
  await g.page.evaluate(() => window.__golf.restart());
  await g.page.waitForFunction(() => window.__golf.caddie.ready, null, { timeout: 120_000 });
  if (await g.page.evaluate(() => window.__golf.caddie.stuck)) fail('a retry kept the stuck count');
  if (g.errors.length) fail(`page errors: ${g.errors.slice(0, 3).join(' | ')}`);
  await g.ctx.close();
}

// ---- judge, a side-wall spot (house 8 after one shot low on the left): the best spot is at the front end
// of the right wall, which barely shows; the lean sends the thumb to the right corner, and a tap there,
// aimed off for the wind, is kept. (The touch points are aimOff's, worked out in the sim for this wind.)
{
  const g = await open('h8');
  await g.page.evaluate(() => { window.__golf.aimAt(-6.6214, 0.7128, -0.02, 0.9); window.__golf.fire(); });
  await g.page.waitForFunction(() => (window.__golf.session.phase === 'aim' && (window.__golf.session.completed || window.__golf.session.failed || window.__golf.show.atTee)), null, { timeout: SETTLE });
  await g.page.waitForFunction(() => window.__golf.caddie.ready, null, { timeout: 120_000 });
  await g.page.waitForTimeout(2500);
  /** Where a world point is on the screen. */
  const screen = (x, y, z) => g.page.evaluate(([x, y, z]) => {
    const cam = window.__golf.renderer.camera;
    const v = cam.position.clone().set(x, y, z).project(cam);
    return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight];
  }, [x, y, z]);
  await g.tap(...(await screen(-2, 3.65, 0)));
  const far = await g.ask();
  if (!/ Try the right corner(, and lower)?\.$/.test(far)) fail(`side-wall spot, a tap far from it: ${far}`);
  console.log(`  h8 side-wall spot, tap on the left: "${far}"`);
  // The right corner, upwind of it by as much as the wind carries the ball.
  await g.tap(...(await screen(4.86, 0.72, 0)));
  const there = await g.ask();
  if (!/I would not change it\.$|You are close\.$|Try (higher|lower)\.$/.test(there)) fail(`side-wall spot, a tap at the right corner: ${there}`);
  console.log(`  h8 side-wall spot, tap at the right corner, aimed off: "${there}"`);
  if (await g.shots() !== 1) fail('side-wall spot: asking fired a shot');
  if (g.errors.length) fail(`page errors: ${g.errors.slice(0, 3).join(' | ')}`);
  await g.ctx.close();
}

// ---- explain (house 3): a lined-up shot does not turn it into a judge
{
  const g = await open('h3');
  await g.tap(150, 300);
  const line = await g.ask();
  if (!/^Look /.test(line) || !/Inspect will show you the shot\.$/.test(line)) fail(`explain after a tap: ${line}`);
  if (await g.shots()) fail('explain: a tap and an ask fired a shot');
  console.log(`  h3 tap then ask: "${line}"`);
  if (g.errors.length) fail(`page errors: ${g.errors.slice(0, 3).join(' | ')}`);
  await g.ctx.close();
}

await browser.close();
console.log(process.exitCode ? 'Caddie touch smoke: FAILED' : 'Caddie touch smoke: ok');
