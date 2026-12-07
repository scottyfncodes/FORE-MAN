import { chromium, devices } from '@playwright/test';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.addInitScript(() => localStorage.setItem('demo-day:golf', JSON.stringify({ version: 3, levels: {}, daily: {}, coached: true, campaign: { current: 'h6', reached: 9, houses: {} } })));
await page.goto('http://localhost:5173/FOREMAN/', { waitUntil: 'networkidle' });
await page.locator('.dd-play').tap(); await page.waitForFunction(() => window.__golf);
await page.waitForTimeout(3000);
const cdp = await ctx.newCDPSession(page);
const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const caption = () => page.evaluate(() => document.querySelector('.dd-caption')?.textContent);
const state = () => page.evaluate(() => { const g = window.__golf; return { pull: g.aim?.pull, shots: g.session.shotsUsed, caddie: g.caddie }; });
// 1. ask with nothing lined up
await page.getByRole('button', { name: /caddie/i }).tap(); await page.waitForTimeout(1500);
console.log('1 nothing:', await caption());
// 2. tap the wall, release, ask
await touch('touchStart', 150, 300); await page.waitForTimeout(100); await touch('touchEnd'); await page.waitForTimeout(400);
await page.getByRole('button', { name: /caddie/i }).tap(); await page.waitForTimeout(2500);
console.log('2 tap then ask:', await caption(), JSON.stringify(await state()));
// 3. pull back and release: fires?
await page.waitForTimeout(6000);
await touch('touchStart', 150, 300); for (let k = 1; k <= 10; k++) { await touch('touchMove', 150, 300 + k * 25); await page.waitForTimeout(30); } await touch('touchEnd'); await page.waitForTimeout(500);
console.log('3 pull+release:', JSON.stringify(await state()));
await browser.close();
