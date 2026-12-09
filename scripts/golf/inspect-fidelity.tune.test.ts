import { test } from 'vitest';
import { explainLine, judgeLine, pointLine, pointLit } from '../../src/golf/game/caddie';
import { HOUSES, houseLevel } from '../../src/golf/game/houses';
import { inspectNote, inspectShot, reachableWeakPoints, shotAt, type InspectView } from '../../src/golf/game/solve';
import { predict } from '../../src/golf/sim/aim';
import { BALLS } from '../../src/golf/sim/balls';
import { PartState } from '../../src/golf/sim/parts';
import { Session } from '../../src/golf/sim/session';

// `pnpm fidelity`: does what Inspect and the caddie say before a first shot match what that shot does?
// Each shot is fired at a fresh house and what Inspect would show (inspectShot, which the play screen
// uses) is set against what falls once the debris has landed. Measures the tool, not whether a person
// can read it.
//  1. The original audit: a 3 x 5 grid on each front wall, plus the caddie's spot (160 shots).
//  2. Near the caddie's spot: a 7 x 7 grid, 10 cm apart, around the point its claim was worked out
//     for (490 shots): what the ball meets first, accuracy on the yellow, stability from aim to aim.
//  3. The two tiers: how often what Inspect expects to fall (solid teal) and what could follow if the
//     gas goes (light teal) really fall.
//  4. The caddie on every house, in its mode.
// HOUSES=h1,h3 narrows it to some houses.
const settle = (s: Session): void => {
  for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step();
  for (let i = 0; i < 600; i++) s.step(); // late debris, as a watching player sees it
};
const pct = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}% (${a}/${b})` : '-');

interface Shot { h: string; i: number; j: number; seen: InspectView; fell: number; gone: Set<number>; onYellow: boolean; note: string }

/** One shot at a fresh house: what Inspect says, then what happens. */
function fireAt(id: string, t: { x: number; y: number; z: number }): Omit<Shot, 'h' | 'i' | 'j' | 'onYellow'> {
  const h = HOUSES.find((q) => q.id === id)!;
  const s = new Session(houseLevel(h), 7, { fastResolve: true });
  const w = s.world;
  const mods = s.mods();
  const aimed = shotAt(w, 'standard', t, 1, mods);
  const seen = inspectShot(w, predict(w, aimed.shot, mods, 4), BALLS.standard, mods.damage);
  const note = inspectNote(w, seen, aimed.reach);
  s.fire(aimed.shot);
  settle(s);
  return { seen, note, fell: w.roofSections().down, gone: new Set(w.parts.filter((p) => (p.house || p.volatile) && p.state !== PartState.Intact).map((p) => p.id)) };
}

test('inspect fidelity', () => {
  const ids = (process.env.HOUSES ?? HOUSES.map((h) => h.id).join(',')).split(',');
  const houses = HOUSES.filter((h) => ids.includes(h.id));

  // ---- 1. the original audit
  let shots = 0, roofShots = 0, roofShown = 0, falseNothing = 0, glanceRoof = 0, glance = 0;
  let hitShots = 0, shownShots = 0, shownNone = 0, within1 = 0, agree = 0, caddieWithin1 = 0;
  let patchN = 0, patchGone = 0, tealN = 0, tealGone = 0, fellN = 0, fellTeal = 0;
  const caddie: string[] = [];
  const all: Shot[] = [];
  for (const h of houses) {
    const w0 = new Session(houseLevel(h), 7, { fastResolve: true }).world;
    const W = w0.info.W;
    const targets: Array<{ x: number; y: number; z: number; says?: number }> = [];
    for (const y of [0.7, w0.info.wallTop * 0.5, w0.info.wallTop - 0.35]) for (let k = 0; k < 5; k++) targets.push({ x: -W / 2 + 0.5 + (k * (W - 1)) / 4, y, z: 0 });
    const spot = reachableWeakPoints(w0, 1, new Session(houseLevel(h), 7).mods())[0];
    if (spot) { const p = w0.parts[spot.part]!; targets.push({ x: p.x, y: p.y, z: p.z, says: spot.roof }); }
    for (const t of targets) {
      const r = fireAt(h.id, t);
      const { seen, fell, gone } = r;
      const patch = seen.patch, teal = seen.threatened, shown = seen.roof;
      shots++;
      all.push({ ...r, h: h.id, i: 99, j: 99, onYellow: false });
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
  console.log('== 1. first shots on a front-wall grid and at the caddie spot');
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

  // ---- 2. near the caddie's spot
  const near: Shot[] = [];
  for (const h of houses) {
    const s0 = new Session(houseLevel(h), 7);
    const w0 = s0.world;
    const spot = reachableWeakPoints(w0, 1, s0.mods())[0];
    if (!spot) continue;
    const c = w0.parts[spot.part]!;
    const yellow = new Set(pointLit(w0, spot));
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const r = fireAt(h.id, { x: c.x + i * 0.1, y: c.y + j * 0.1, z: c.z });
      near.push({ ...r, h: h.id, i, j, onYellow: yellow.has(r.seen.struck) });
    }
  }
  all.push(...near);
  console.log('\n== 2. near the caddie spot (7 x 7 aims, 10 cm apart, full pull)');
  const kinds: Record<string, [number, number, number, number]> = {};
  let askHouse = 0;
  for (const r of all) {
    const k = r.seen.hit === 'object' ? `object (${r.seen.label})` : r.seen.hit === 'house' && r.seen.label ? `house (${r.seen.label})` : r.seen.hit;
    const e = (kinds[k] ??= [0, 0, 0, 0]);
    e[0]++;
    if (r.fell) { e[1]++; if (r.seen.roof) e[2]++; }
    if (Math.abs(r.seen.roof - r.fell) <= 1) e[3]++;
    if (r.seen.hit !== 'none' && /aim at the house/i.test(r.note)) askHouse++;
  }
  console.log('first contact (all shots above): shots | dropped roof | of those, Inspect showed roof | Inspect within one');
  for (const [k, [n, dr, sr, w1]] of Object.entries(kinds).sort((a, b) => b[1][0] - a[1][0])) console.log(`  ${k.padEnd(28)} ${String(n).padStart(4)} | ${String(dr).padStart(3)} | ${pct(sr, dr).padStart(12)} | ${pct(w1, n)}`);
  console.log(`notes asking to aim at the house while the shot meets something: ${askHouse}`);
  const yel = near.filter((r) => r.onYellow);
  console.log(`ball meets the caddie's yellow (as point mode lights it): ${yel.length} aims; Inspect = outcome ${pct(yel.filter((r) => r.seen.roof === r.fell).length, yel.length)}, within one ${pct(yel.filter((r) => Math.abs(r.seen.roof - r.fell) <= 1).length, yel.length)}`);
  console.log(`all near aims: Inspect = outcome ${pct(near.filter((r) => r.seen.roof === r.fell).length, near.length)}, within one ${pct(near.filter((r) => Math.abs(r.seen.roof - r.fell) <= 1).length, near.length)}`);
  for (const h of houses) {
    const rs = near.filter((r) => r.h === h.id), y = rs.filter((r) => r.onYellow);
    console.log(`  ${h.id.padEnd(4)} on yellow ${String(y.length).padStart(2)}: Inspect = outcome ${y.filter((r) => r.seen.roof === r.fell).length}, within one ${y.filter((r) => Math.abs(r.seen.roof - r.fell) <= 1).length} | all 49: = ${rs.filter((r) => r.seen.roof === r.fell).length}, within one ${rs.filter((r) => Math.abs(r.seen.roof - r.fell) <= 1).length}`);
  }
  // Stability and determinism.
  const byPatch = new Map<string, Shot[]>();
  for (const r of near) { const k = `${r.h}|${r.seen.patch.join()}`; (byPatch.get(k) ?? byPatch.set(k, []).get(k)!).push(r); }
  let mixed = 0;
  for (const g of byPatch.values()) if (new Set(g.map((r) => `${r.seen.roof}/${r.seen.threatened.join()}`)).size > 1) mixed++;
  let pairs = 0, fFlip = 0, oFlip = 0;
  for (const r of near) for (const [di, dj] of [[1, 0], [0, 1]] as const) {
    const q = near.find((x) => x.h === r.h && x.i === r.i + di && x.j === r.j + dj);
    if (!q) continue;
    pairs++;
    if (q.seen.roof !== r.seen.roof) fFlip++;
    if (q.fell !== r.fell) oFlip++;
  }
  console.log(`determinism: patches ${byPatch.size}, same patch read two ways ${mixed}`);
  console.log(`stability: neighbouring aims (10 cm) whose roof reading differs ${pct(fFlip, pairs)}; whose outcome differs ${pct(oFlip, pairs)}`);

  // ---- 3. the two tiers
  let sN = 0, sF = 0, cN = 0, cF = 0;
  const claim = { sure: [0, 0, 0], gasOnly: [0, 0, 0], bricks: [0, 0, 0] };
  for (const r of all) {
    for (const id of r.seen.sure) { sN++; if (r.gone.has(id)) sF++; }
    for (const id of r.seen.chained) { cN++; if (r.gone.has(id)) cF++; }
    const sureRoof = r.seen.roof - r.seen.roofChained;
    if (sureRoof) { claim.sure[0]!++; if (r.fell) claim.sure[1]!++; if (Math.abs(r.fell - r.seen.roof) <= 1) claim.sure[2]!++; }
    else if (r.seen.roofChained) {
      // Split by what sets the gas off: the ball or the collapse, or only bricks falling on a bottle.
      const c = r.seen.roofMasonry === r.seen.roofChained ? claim.bricks : claim.gasOnly;
      c[0]!++; if (r.fell) c[1]!++; if (Math.abs(r.fell - r.seen.roof) <= 1) c[2]!++;
    }
  }
  console.log(`\n== 3. the two tiers (all ${all.length} shots)`);
  console.log(`solid teal (structure alone) that fell:   ${pct(sF, sN)}`);
  console.log(`light teal (if the gas goes) that fell:   ${pct(cF, cN)}`);
  console.log(`roof claimed from the structure alone: ${claim.sure[0]} shots, some roof fell ${claim.sure[1]}, within one ${claim.sure[2]}`);
  console.log(`roof claimed only if the gas goes:     ${claim.gasOnly[0]} shots, some roof fell ${claim.gasOnly[1]}, within one ${claim.gasOnly[2]}`);
  console.log(`  ...and only if falling bricks set it off: ${claim.bricks[0]} shots, some roof fell ${claim.bricks[1]}, within one ${claim.bricks[2]}`);

  // ---- 4. the caddie, house by house
  console.log('\n== 4. the caddie in its mode');
  for (const h of houses) {
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const m = s.mods();
    const spot = reachableWeakPoints(w, 1, m)[0];
    if (!spot) { console.log(`${h.id} [${h.caddie}] nothing found`); continue; }
    const line = h.caddie === 'point' ? `${pointLine(spot)} (lights ${pointLit(w, spot).length} parts)`
      : h.caddie === 'explain' ? `${explainLine(w, spot)} (lights nothing)`
      : `asked with nothing lined up: "${judgeLine(null, spot)}" | lined up on its own best spot: "${judgeLine(inspectShot(w, predict(w, shotAt(w, 'standard', w.parts[spot.part]!, 1, m).shot, m), BALLS.standard, m.damage), spot)}"`;
    console.log(`${h.id} [${h.caddie}] ${line}`);
  }
}, 7_200_000);
