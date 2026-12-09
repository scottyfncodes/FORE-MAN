/**
 * Step 8 on the iOS Simulator, after the session has ended: nothing of any record is anywhere on
 * the simulated iPhone. Each record's `started` time (to the millisecond, unique to that record)
 * is searched for in every file of every booted simulator, and every Downloads folder is listed
 * for files newer than the run. Adds the results to the report as step 8 checks.
 *
 *   node scripts/golf/facilitator/scan-simulator.mjs <report.json> <run-start-epoch-seconds>
 */
import { execFileSync } from 'node:child_process';
import { openSync, readSync, closeSync, readdirSync, readFileSync, lstatSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const [reportPath, since] = process.argv.slice(2);
const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const started = report.started ?? [];
const sinceMs = Number(since) * 1000;

const booted = JSON.parse(execFileSync('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'], { encoding: 'utf8' }));
const udids = Object.values(booted.devices).flat().map((d) => d.udid);
const roots = udids.map((u) => join(homedir(), 'Library/Developer/CoreSimulator/Devices', u, 'data'));

const hits = [];
const downloads = [];
let files = 0;
let bytes = 0;
const needles = started.map((s) => Buffer.from(s));
const CHUNK = 1 << 20;

function scanFile(path, size) {
  files++;
  bytes += size;
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(CHUNK + 64);
    let carry = 0;
    for (let pos = 0; pos < size; pos += CHUNK) {
      const n = readSync(fd, buf, carry, CHUNK, pos);
      const view = buf.subarray(0, carry + n);
      for (const nd of needles) if (view.indexOf(nd) >= 0) { hits.push(`${path} holds ${nd}`); return; }
      carry = Math.min(64, view.length);
      view.copy(buf, 0, view.length - carry);
    }
  } finally {
    closeSync(fd);
  }
}

function walk(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const p = join(dir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walk(p);
    else if (st.isFile()) {
      // Where a download from Safari can land (the Files app's Downloads, on the device or in a
      // file provider); iOS's own caches have Downloads folders for system assets, which are not.
      if (/\/Downloads\//.test(p) && !/\/Library\/Caches\//.test(p) && st.mtimeMs >= sinceMs) downloads.push(p);
      if (st.size > 0 && st.size < 512 * 1024 * 1024) scanFile(p, st.size);
    }
  }
}
for (const r of roots) walk(r);

const checks = [
  { step: 8, id: `the simulated iPhone holds nothing of any record (${started.length} records, ${files} files, ${Math.round(bytes / 1e6)} MB searched)`, ok: started.length > 0 && files > 100 && hits.length === 0, detail: hits.slice(0, 5).join('; ') },
  { step: 8, id: 'no file appeared in any Downloads folder on the simulated iPhone during the run', ok: downloads.length === 0, detail: downloads.slice(0, 5).join('; ') },
];
for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} [8] ${c.id}${c.detail ? `: ${c.detail}` : ''}`);
report.checks.push(...checks);
report.ok = report.ok && checks.every((c) => c.ok);
writeFileSync(reportPath, JSON.stringify(report, null, 2));
if (!checks.every((c) => c.ok)) process.exitCode = 1;
