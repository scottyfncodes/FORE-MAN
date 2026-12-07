import { test } from 'vitest';
import { HOUSES, houseLevel } from '../../src/golf/game/houses';
import { inspectShot, reachableWeakPoints, shotAt } from '../../src/golf/game/solve';
import { predict } from '../../src/golf/sim/aim';
import { BALLS } from '../../src/golf/sim/balls';
import { PartState } from '../../src/golf/sim/parts';
import { Session } from '../../src/golf/sim/session';

// `pnpm fidelity`: does what Inspect and the caddie say before a first shot match what that shot does?
// Fires a full-pull standard ball at a 3 x 5 grid on each house's front wall, plus the caddie's spot,
// each on a fresh house, and compares what Inspect would show (inspectShot, which the play screen's
// updateInspection uses) with what falls once the debris has landed. Measures the tool, not whether a
// person can read it. "Inspect said nothing" is the state where nothing is shown as threatened.
const settle = (s: Session): void => {
  for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step();
  for (let i = 0; i < 600; i++) s.step(); // late debris, as a watching player sees it
};
const pct = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}% (${a}/${b})` : '-');

test('inspect fidelity', () => {
  let shots = 0, roofShots = 0, roofShown = 0, falseNothing = 0, glanceRoof = 0, glance = 0;
  let hitShots = 0, shownShots = 0, shownNone = 0, within1 = 0, agree = 0, caddieWithin1 = 0;
  let patchN = 0, patchGone = 0, tealN = 0, tealGone = 0, fellN = 0, fellTeal = 0;
  const caddie: string[] = [];
  for (const h of HOUSES) {
    const w0 = new Session(houseLevel(h), 7, { fastResolve: true }).world;
    const W = w0.info.W;
    const targets: Array<{ x: number; y: number; z: number; says?: number }> = [];
    for (const y of [0.7, w0.info.wallTop * 0.5, w0.info.wallTop - 0.35]) for (let k = 0; k < 5; k++) targets.push({ x: -W / 2 + 0.5 + (k * (W - 1)) / 4, y, z: 0 });
    const spot = reachableWeakPoints(w0, 1, new Session(houseLevel(h), 7).mods())[0];
    if (spot) { const p = w0.parts[spot.part]!; targets.push({ x: p.x, y: p.y, z: p.z, says: spot.roof }); }
    for (const t of targets) {
      const s = new Session(houseLevel(h), 7, { fastResolve: true });
      const w = s.world;
      const mods = s.mods();
      const shot = shotAt(w, 'standard', t, 1, mods).shot;
      const pr = predict(w, shot, mods, 4);
      const seen = inspectShot(w, pr, BALLS.standard, mods.damage);
      const patch = seen.patch;
      const teal = seen.threatened;
      const shown = seen.roof;
      s.fire(shot);
      settle(s);
      const fell = w.roofSections().down;
      const gone = new Set(w.parts.filter((p) => p.house && p.state !== PartState.Intact).map((p) => p.id));
      shots++;
      if (t.says !== undefined) {
        caddie.push(`${h.id} caddie says ${t.says}, Inspect shows ${shown}, ${fell} fell`);
        if (t.says === shown) agree++;
        if (Math.abs(t.says - fell) <= 1) caddieWithin1++;
      }
      if (!patch.length) { glance++; if (fell) glanceRoof++; continue; }
      hitShots++;
      if (Math.abs(shown - fell) <= 1) within1++;
      if (shown) { shownShots++; if (!fell) shownNone++; }
      if (fell) { roofShots++; if (shown) roofShown++; if (!teal.length) falseNothing++; }
      patchN += patch.length; patchGone += patch.filter((id) => gone.has(id)).length;
      tealN += teal.length; tealGone += teal.filter((id) => gone.has(id)).length;
      const ps = new Set(patch);
      for (const id of gone) if (!ps.has(id)) { fellN++; if (teal.includes(id)) fellTeal++; }
    }
  }
  console.log(caddie.join('\n'));
  console.log(`shots ${shots}`);
  console.log(`dark patch parts that broke:                      ${pct(patchGone, patchN)}`);
  console.log(`teal parts that fell:                             ${pct(tealGone, tealN)}`);
  console.log(`what fell (beyond the patch) that was teal:        ${pct(fellTeal, fellN)}`);
  console.log(`roof-dropping shots where Inspect showed roof:     ${pct(roofShown, roofShots)}`);
  console.log(`roof-dropping shots where Inspect said "nothing":  ${pct(falseNothing, roofShots)}`);
  console.log(`"glances off" shots that dropped roof:             ${pct(glanceRoof, glance)}`);
  console.log(`caddie and Inspect agree at the caddie's spot:     ${agree}/${caddie.length} houses`);
  console.log(`caddie within one section of the outcome:          ${caddieWithin1}/${caddie.length} houses`);
  console.log(`over-prediction: Inspect showed roof, none fell:   ${pct(shownNone, shownShots)}`);
  console.log(`Inspect's roof count within one of the outcome:    ${pct(within1, hitShots)}`);
}, 1_800_000);
