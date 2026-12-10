/**
 * The scripted facilitator session (session.mjs) in Playwright, on an emulated iPhone 13:
 *   BROWSER=chromium (default) or BROWSER=webkit (the engine under Safari; CI installs it).
 * Taps are real touch taps on the buttons. On top of the session's own checks it watches every
 * download, request and request body for the whole run.
 *
 *   node scripts/golf/facilitator/run-playwright.mjs        (needs `pnpm preview`, or SMOKE_URL)
 * Writes a JSON report and screenshots to OUT (default facilitator-report/<browser>).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, devices, webkit } from '@playwright/test';
import { runFacilitatorSession } from './session.mjs';
import { FIND } from './find.mjs';

const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const NAME = process.env.BROWSER ?? 'chromium';
const OUT = process.env.OUT ?? join('facilitator-report', NAME);
mkdirSync(OUT, { recursive: true });

const engine = NAME === 'webkit' ? webkit : chromium;
const browser = await engine.launch(NAME === 'webkit' ? {} : { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const PULSE = 'https://haveanapp-pulse-collect.vercel.app/p.js';
const origin = new URL(BASE).origin;

let ctx = null;
let page = null;
const downloads = [];
const offsite = [];
const bodies = [];
const pageErrors = [];
const popups = [];

async function fresh() {
  if (ctx) await ctx.close(); // a private tab closed: everything in it goes
  ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, acceptDownloads: true });
  page = await ctx.newPage();
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  page.on('popup', (p) => popups.push(p.url()));
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith('blob:') && !u.startsWith('data:') && u !== PULSE) offsite.push(`${r.method()} ${u}`);
    if (r.postData()) bodies.push(r.postData());
  });
}

const driver = {
  name: `${NAME} (Playwright, emulated iPhone 13)`,
  async open(url, { fresh: isFresh = false } = {}) {
    if (isFresh || !page) await fresh();
    await page.goto(url, { waitUntil: 'load' });
  },
  async js(fn, ...args) {
    return page.evaluate(([src, a]) => (0, eval)(`(${src})`)(...a), [fn.toString(), args]);
  },
  async tap(source) {
    const handle = await page.evaluateHandle(([find, s]) => (0, eval)(`(${find})`)(s), [FIND.toString(), source]);
    const el = handle.asElement();
    if (!el) throw new Error(`no button matching /${source}/`);
    // A person waits for the screen to stop shaking before tapping. After a big collapse the HUD
    // rattles for each wave of debris, and a software-rendered CI browser draws few frames a
    // second, so wait (up to a minute) until the button has held still for half a second.
    await el.evaluate((e) => new Promise((done) => {
      const t0 = performance.now();
      let last = '';
      let since = t0;
      const tick = () => {
        const r = e.getBoundingClientRect();
        const now = performance.now();
        const key = `${r.x.toFixed(1)},${r.y.toFixed(1)},${r.width.toFixed(1)},${r.height.toFixed(1)}`;
        if (key !== last) { last = key; since = now; }
        if (now - since >= 500 || now - t0 > 60_000) done();
        else setTimeout(tick, 50);
      };
      tick();
    }));
    try {
      await el.tap({ timeout: 30_000 });
    } catch (e) {
      await page.screenshot({ path: join(OUT, `tap-failed-${source.replace(/\W+/g, '_')}.png`) }).catch(() => {});
      throw e;
    }
  },
  async screenshot(name) {
    await page.screenshot({ path: join(OUT, `${name}.png`) });
  },
  async extraChecks(records) {
    const marks = records.map((r) => r.started);
    return [
      { step: 8, id: 'no download started at any point in the run', ok: downloads.length === 0, detail: downloads.join(', ') },
      { step: 8, id: 'no new window or share sheet opened', ok: popups.length === 0, detail: popups.join(', ') },
      { step: 8, id: 'no request left the site (other than loading the analytics script)', ok: offsite.length === 0, detail: offsite.join(', ') },
      { step: 8, id: 'no request body carried any of the record', ok: !bodies.some((b) => marks.some((m) => b.includes(m)) || /"entries"|"leanSaid"/.test(b)), detail: `${bodies.length} bodies` },
      { step: '-', id: 'no page errors', ok: pageErrors.length === 0, detail: pageErrors.join('; ') },
    ];
  },
};

const sheetMarkdown = readFileSync(new URL('../../../docs/usability/judge-playtest/observation-sheet.md', import.meta.url), 'utf8');
console.log(`facilitator session on ${driver.name}, ${BASE}`);
const report = await runFacilitatorSession(driver, { base: BASE, sheetMarkdown });
await ctx?.close();
await browser.close();
writeFileSync(join(OUT, 'report.json'), JSON.stringify({ ...report, version: (await import('@playwright/test/package.json', { with: { type: 'json' } })).default.version }, null, 2));
const failed = report.checks.filter((c) => !c.ok);
console.log(`${report.checks.length - failed.length} of ${report.checks.length} checks passed on ${driver.name}`);
if (!report.ok) process.exitCode = 1;
