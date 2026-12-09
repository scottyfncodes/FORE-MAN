/**
 * A facilitator report as markdown, step by step (for the CI job summary and the PR).
 *   node scripts/golf/facilitator/summary.mjs <report.json> [title]
 */
import { readFileSync } from 'node:fs';

const [path, title] = process.argv.slice(2);
const r = JSON.parse(readFileSync(path, 'utf8'));
const out = [`### ${title ?? r.driver}`, ''];
if (r.ran === false) {
  out.push(`Not run: ${r.reason}. No real-device result is claimed.`);
} else {
  const STEPS = {
    1: 'fresh tab: houses 1, 6, 8, 10 open; analytics opted out',
    2: 'house 6: ask, shoot; pause and end-of-house menus offer the summary, no file',
    3: 'summary readable; unfinished attempt "in progress"',
    4: 'The record opens and scrolls; every summary row equals an independent scoring',
    5: 'observation sheet filled from the summary alone; 70% row added up from counts',
    6: 'switch to plain and back in the same tab: houses kept, no lean words',
    7: '?playtest=norecord: houses open, no record, no summary',
    8: 'nothing of the record stored, downloaded, sent or left on the device',
    9: 'no ?playtest: house 1 only',
    '-': 'the run itself',
  };
  const passed = r.checks.filter((c) => c.ok).length;
  out.push(`**${r.ok ? 'PASS' : 'FAIL'}**: ${passed} of ${r.checks.length} checks. ${r.capabilities ? `Browser: ${r.capabilities.browserName} ${r.capabilities.browserVersion ?? ''}, ${r.capabilities.platformName ?? ''} ${r.capabilities['safari:platformVersion'] ?? ''}.` : ''}`, '', '| Step | What | Checks | Result |', '|---|---|---|---|');
  for (const [step, what] of Object.entries(STEPS)) {
    const cs = r.checks.filter((c) => String(c.step) === step);
    if (!cs.length) continue;
    const bad = cs.filter((c) => !c.ok).length;
    out.push(`| ${step} | ${what} | ${cs.length} | ${bad ? `${bad} failed` : 'pass'} |`);
  }
  const failed = r.checks.filter((c) => !c.ok);
  if (failed.length) out.push('', '**Failed:**', ...failed.map((c) => `- [${c.step}] ${c.id}: ${c.detail}`));
  if (r.errors?.length) out.push('', '```', r.errors.join('\n').slice(0, 1500), '```');
}
console.log(out.join('\n'));
