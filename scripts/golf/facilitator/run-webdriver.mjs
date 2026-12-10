/**
 * The scripted facilitator session (session.mjs) in Mobile Safari, over plain W3C WebDriver
 * (Node's fetch; no client library):
 *
 *   TARGET=simulator  Apple's safaridriver driving Safari in the iOS Simulator (macOS with Xcode;
 *                     CI: .github/workflows/device-checks.yml). WEBDRIVER_URL defaults to
 *                     http://127.0.0.1:4444.
 *   TARGET=browserstack  a real iPhone on BrowserStack, when BROWSERSTACK_USERNAME and
 *                     BROWSERSTACK_ACCESS_KEY are set (the page is reached through BrowserStack Local).
 *
 * Taps are WebDriver element clicks on the buttons, which Safari delivers as a tap. A "fresh
 * private tab" is the same tab with its storage cleared, which is all the page keeps; the
 * playtest record itself only ever lives in the page's memory.
 *
 * Writes report.json and screenshots to OUT (default facilitator-report/<target>).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runFacilitatorSession } from './session.mjs';
import { FIND } from './find.mjs';

const TARGET = process.env.TARGET ?? 'simulator';
const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/FORE-MAN/';
const OUT = process.env.OUT ?? join('facilitator-report', TARGET);
mkdirSync(OUT, { recursive: true });
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

let hub;
let headers = { 'content-type': 'application/json' };
let capabilities;
if (TARGET === 'browserstack') {
  const user = process.env.BROWSERSTACK_USERNAME;
  const key = process.env.BROWSERSTACK_ACCESS_KEY;
  if (!user || !key) {
    console.log('BrowserStack credentials are not set: no real-device run. Nothing is reported as passed.');
    writeFileSync(join(OUT, 'report.json'), JSON.stringify({ driver: 'browserstack', ran: false, reason: 'no BROWSERSTACK_USERNAME / BROWSERSTACK_ACCESS_KEY' }, null, 2));
    process.exit(0);
  }
  hub = 'https://hub-cloud.browserstack.com/wd/hub';
  headers.authorization = `Basic ${Buffer.from(`${user}:${key}`).toString('base64')}`;
  capabilities = {
    browserName: 'safari',
    'bstack:options': {
      deviceName: process.env.BS_DEVICE ?? 'iPhone 15',
      osVersion: process.env.BS_OS ?? '17',
      realMobile: 'true',
      local: 'true',
      localIdentifier: process.env.BROWSERSTACK_LOCAL_IDENTIFIER,
      projectName: 'FORE-MAN',
      buildName: process.env.BS_BUILD ?? 'playtest acceptance',
      sessionName: 'facilitator session',
    },
  };
} else {
  hub = process.env.WEBDRIVER_URL ?? 'http://127.0.0.1:4444';
  capabilities = { browserName: 'Safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceType': 'iPhone', ...(process.env.SIM_UDID ? { 'safari:deviceUDID': process.env.SIM_UDID } : {}) };
}

async function wd(method, path, body) {
  // A command Safari never answers fails the run instead of hanging it (starting a session can be slow).
  const signal = AbortSignal.timeout(method === 'POST' && path === '/session' ? 300_000 : 120_000);
  const res = await fetch(`${hub}${path}`, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || (json.value && json.value.error)) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json.value ?? json).slice(0, 300)}`);
  return json.value;
}

// A whole run, session start included, takes about 15 minutes in the simulator. Past 40, stop with what was logged so far,
// before the CI job's own limit cuts it off with no output.
setTimeout(() => { console.log('FAIL the run took longer than 40 minutes; stopped'); process.exit(1); }, 40 * 60_000).unref();
// Starting Safari in a freshly booted simulator sometimes times out: try five times, 30 seconds apart.
let created;
for (let attempt = 1; ; attempt++) {
  try {
    created = await wd('POST', '/session', { capabilities: { alwaysMatch: capabilities } });
    break;
  } catch (e) {
    if (attempt === 5) throw e;
    console.log(`  session not created (attempt ${attempt}): ${String(e).slice(0, 200)}; trying again`);
    await new Promise((r) => setTimeout(r, 30_000));
  }
}
const sid = created.sessionId;
const caps = created.capabilities ?? {};
const S = (p) => `/session/${sid}${p}`;
console.log(`session ${sid}: ${caps.browserName} ${caps.browserVersion ?? ''} on ${caps.platformName ?? ''} ${caps['safari:platformVersion'] ?? caps.platformVersion ?? ''} ${caps['safari:deviceName'] ?? caps.deviceName ?? ''}`);

const exec = (script, args = []) => wd('POST', S('/execute/sync'), { script, args });
/** Taps that WebDriver delivered nowhere, pressed from the page instead: reported, never hidden. */
const tapFallbacks = [];
let touchTaps = 0;
let clickTaps = 0;
let touchError = '';
const driver = {
  name: TARGET === 'browserstack' ? 'Safari on a real iPhone (BrowserStack)' : 'Mobile Safari in the iOS Simulator (safaridriver)',
  async open(url, { fresh = false } = {}) {
    if (fresh) {
      // A new private tab: nothing left over from before (the page keeps nothing else).
      await wd('POST', S('/url'), { url });
      await exec('localStorage.clear(); sessionStorage.clear();');
    }
    await wd('POST', S('/url'), { url });
  },
  async js(fn, ...args) {
    return exec(`return (${fn.toString()}).apply(null, arguments);`, args);
  },
  async tap(source) {
    const el = await exec(`const e = (${FIND.toString()})(arguments[0]); if (e) { window.__tapSeen = false; e.addEventListener('click', () => { window.__tapSeen = true; }, { once: true, capture: true }); } return e;`, [source]);
    if (!el || !el[ELEMENT]) throw new Error(`no button matching /${source}/`);
    // Whether the press arrived: the button's own click listener saw it, or the page navigated away
    // (a new document has no flag). A page too busy to answer is not taken as a yes: keep asking, for
    // up to 15 answers or 30 seconds.
    const reached = async () => {
      const until = Date.now() + 30_000;
      for (let answers = 0; answers < 15 && Date.now() < until; ) {
        const seen = await exec('return window.__tapSeen === undefined ? true : window.__tapSeen;').catch(() => null);
        if (seen === true) return true;
        if (seen === false) answers++;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    };
    // A finger on the button's centre and off again (W3C touch actions), as a thumb does.
    try {
      await wd('POST', S('/actions'), { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
        { type: 'pointerMove', duration: 0, origin: { [ELEMENT]: el[ELEMENT] }, x: 0, y: 0 },
        { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 60 }, { type: 'pointerUp', button: 0 },
      ] }] });
      await wd('DELETE', S('/actions')).catch(() => {});
      if (await reached()) { touchTaps++; return; }
    } catch (e) {
      if (!touchError) touchError = String(e).slice(0, 200);
    }
    // Then a WebDriver element click.
    await wd('POST', S(`/element/${el[ELEMENT]}/click`), {}).catch(() => {});
    if (await reached()) { clickTaps++; return; }
    const why = await exec(`const e = (${FIND.toString()})(arguments[0]); if (!e) return 'gone'; const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return JSON.stringify({ rect: [r.left, r.top, r.width, r.height].map(Math.round), vw: innerWidth, vh: innerHeight, under: top ? top.tagName + '.' + top.className : null });`, [source]).catch((e) => String(e));
    tapFallbacks.push(`/${source}/ ${why}`);
    console.log(`  note: the WebDriver tap on /${source}/ did not reach the page (${why}); pressed from the page instead`);
    await exec(`const e = (${FIND.toString()})(arguments[0]); if (e) e.click();`, [source]);
  },
  async screenshot(name) {
    const png = await wd('GET', S('/screenshot'));
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(png, 'base64'));
  },
  async extraChecks() {
    const ua = await exec('return navigator.userAgent;');
    return [
      { step: '-', id: 'ran in Mobile Safari (an iPhone user agent, not desktop WebKit)', ok: /iPhone/.test(ua) && /Mobile\/\w+/.test(ua) && /Safari\//.test(ua), detail: ua },
      { step: '-', id: `how buttons were pressed: ${touchTaps} by touch, ${clickTaps} by WebDriver click, ${tapFallbacks.length} from the page (WebDriver reached nothing)`, ok: true, detail: [touchError && `touch actions: ${touchError}`, ...tapFallbacks.slice(0, 5)].filter(Boolean).join(' | ') },
    ];
  },
};

const sheetMarkdown = readFileSync(new URL('../../../docs/usability/judge-playtest/observation-sheet.md', import.meta.url), 'utf8');
console.log(`facilitator session on ${driver.name}, ${BASE}`);
let report;
try {
  report = await runFacilitatorSession(driver, { base: BASE, sheetMarkdown });
} finally {
  await wd('DELETE', S('')).catch(() => {});
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify({ ...report, ran: true, capabilities: caps, startedAt: process.env.RUN_STARTED ?? null }, null, 2));
const failed = report.checks.filter((c) => !c.ok);
console.log(`${report.checks.length - failed.length} of ${report.checks.length} checks passed on ${driver.name}`);
if (!report.ok) process.exitCode = 1;
