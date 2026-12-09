# Phase 1 usability validation

December 2026. Build checked: production, https://scottyfncodes.github.io/FOREMAN/ (main at `8ad16ba`, service worker `foreman-v15`).

**Central question:** can someone understand a building well enough to make an intelligent demolition decision before taking the shot?

**Status:** no human sessions have been run yet. Everything below comes from the production build in emulated iPhones and from deterministic simulation. Those results tell us what the tools say and whether what they say is true. They do not tell us whether a person understands it. The human study is ready to run: see [moderator-script.md](moderator-script.md) and [observation-sheet.md](observation-sheet.md).

## Summary

The layout, touch and window-aiming fixes from Phase 1 hold up on every device configuration tested. The Inspect view itself has a problem that should be fixed before people are asked to learn from it: **it routinely predicts less than happens, and it contradicts the caddie about the caddie's own spot.** A first-time player who trusts Inspect will often see "Nothing rests on what this shot knocks out" and then watch the roof come down. That teaches them to ignore Inspect, which is the opposite of the Phase 2 premise that knowledge is progression.

**Recommendation:** Phase 1 is ready to build on for layout, input and progress. It is **not yet ready** as the basis for knowledge-driven progression. Fix problems 1 and 2 below (a change to what the inspect view projects, not to gameplay), re-run `pnpm fidelity`, then run the 3 to 5 player study. Running the study first would mostly measure the known defect. One pilot session now, to rehearse the script, is still worthwhile.

## What was measured

| Check | How | Result |
|---|---|---|
| Safe areas | Production build, 6 configurations: iPhone SE 3 and 15 Pro, portrait and landscape, Safari tab and Home Screen, with emulated notch and home-indicator insets | Pass. No control sits inside an inset in any configuration |
| Touch targets | Every visible control on the play screen | Pass. All 46 pt or larger (tools 54 x 52, ball 58). The only smaller element is the visually hidden screen-reader Shoot button, by design |
| HUD over the house | Projected roof sections and front bricks against HUD boxes | Pass, with one exception: on iPhone 15 Pro Safari landscape the tool column covers the end of one roof section |
| Touching a window | Real touch on the upper-left front window, all 6 configurations | Pass. The target lands on the pane at 1.95 m, not the ground behind it |
| Dark "Knocked out" patch | `pnpm fidelity`: 160 first shots, 10 houses | Accurate. 97% of dark parts break |
| Teal "Rests on it" | same | Teal parts do fall (87%), but teal is only **8%** of what falls beyond the patch |
| Roof prediction | same | Of 42 shots that dropped roof, Inspect showed any roof section in **15 (36%)** and said "Nothing rests on..." for **14 (33%)** |
| Caddie vs Inspect at the caddie's spot | same | Disagree on **8 of 10 houses**. Caddie's claim within one section of the outcome on 7 of 10 |
| Load colours on a fresh house | Share of the parts the camera sees, per colour band | 70 to 89% pale. On houses 1 and 2, **0%** reach the red end of the legend |
| Does red mean "hit here"? | Hottest part in the knocked-out patch, roof-dropping shots vs the rest | Weak signal. House 1: 0.39 vs 0.46 (inverted). Houses 5, 8, 9: somewhat higher for shots that work |
| Caddie wait | Production build, frames from asking to the answer (the search runs 6 ms per frame), at 1x and 4x CPU throttling | At 60 fps: 0.13 s (h1) to 0.85 s (h10); with a 4x slower CPU 0.4 s to 2.8 s; double those at 30 fps. Needs a real phone |
| Inspect frame cost | Sweeping the aim across the house with Inspect on and off | No measurable difference |
| Colour vision | CIE76 distance between Inspect colours, normal and simulated protan, deutan, tritan | Teal vs plain grey drops to 12 for protan players. Pale vs plain is 18 for everyone, and "plain" is not in the legend |

Software rendering in this container runs at 5 to 10 fps, so wall-clock times from it say nothing about a phone. The frame counts above are the transferable number.

## Evidence: the house 3 contradiction

Same spot, same shot, production build:

| Caddie | Inspect, aimed at the yellow | After the shot |
|---|---|---|
| ![Caddie: Hit the yellow. 2 roof sections are leaning on it.](img/h3-caddie.jpg) | ![Inspect: Nothing rests on what this shot knocks out.](img/h3-inspect-same-spot.jpg) | ![Two roof sections down](img/h3-after.jpg) |
| "Hit the yellow. 2 roof sections are leaning on it." | "Nothing rests on what this shot knocks out. The wall around it carries the load." | 2 of 6 sections down |

## Usability problems, by priority

Problems 1 to 3 bear directly on the central question. None of these were fixed in this pass.

**1. Inspect under-predicts, so it teaches players not to trust it.** Teal comes from `projectLoss(patch, 0)`: only parts that lose their support path. Real collapses mostly come from overload and falling debris, which Inspect leaves out. In two shots out of three that bring roof down, Inspect showed no roof falling. The Phase 1 PR description said Inspect included overload rounds. That was wrong: only the caddie does.

**2. The caddie and Inspect disagree about the same spot (8 of 10 houses).** The caddie ranks by a stand-in patch with three overload rounds. Inspect uses the real impact patch and no overload. On house 8 the caddie promises 4 sections and the shot drops none. On house 10 it promises 2 and the shot drops 4.

**3. The load colours carry little decision information where players learn them.** On houses 1 and 2 nothing is "at its limit", so the red end of the legend is never seen. Where red does appear, it only loosely tracks which shots bring the roof down. The roof sections, which are the objective, show pale on a fresh house, which can read as "the roof is fine".

**4. "That hit only glances off" is misleading.** It appears when the guide's first contact is a bench, mailbox, flower pot or the porch slab. In 6 of 18 such shots the ball carried on and dropped roof. Gas bottles, the biggest source of collapse, have no representation in Inspect at all.

**5. The prediction disappears when the outcome plays.** Inspect colours are drawn only while aiming. The collapse plays in normal colours, so comparing "what I expected" with "what fell" depends on memory. That makes the predict-then-check loop hard to learn from.

**6. The caddie's yellow paints over the dark knocked-out patch** when both are on (see the middle image above).

**7. Nothing in the first run points at Inspect or the caddie.** The coach covers only "touch a spot, pull back, let go". House 1 can be cleared without either tool. The buttons are labelled and well placed, so discovery may still happen: this is a hypothesis for the study, not a finding.

**8. The caddie may turn the game into following instructions.** A bot that only shoots the yellow clears 9 of 10 houses (`pnpm compare`). The caddie is free and unlimited. Whether people actually lean on it is for the study to show. Any change here is a Phase 2 design decision.

**9. The caddie's wait grows with house size.** The estimate is under a second on a recent iPhone. On an older phone at 30 fps, house 10 could take around 5 s behind "Let me look at it." Measure on a real device.

**10. Colour details.** Teal against plain grey is weak for protan players. "Plain" grey (parts with no load reading) is not explained in the legend and sits close to "pale". The near-black knocked-out colour is close to dark window openings and shadows.

**11. Landscape and first-run polish.** The coach text sits under the Inspect legend in landscape (it reads "PULL BACK, LET"). The house name is cut off in the card on first play ("STARTE..." on iPhone SE). The card and legend touch by 1 px on iPhone 15 Pro Safari landscape. The Caddie button stays lit like a toggle, though it is not a mode.

![First play on iPhone SE](img/first-play-se.jpg) ![Landscape Inspect, aimed through a window](img/landscape-inspect-window.jpg)

## Proposed fixes (not implemented; for approval)

- **For 1 and 2:** give Inspect and the caddie one projection, computed from the real impact patch. Either include overload rounds and measure the gain, or run the deterministic simulation forward on a copy of the house, spread over frames once the aim rests. The second option is exact. It also turns Inspect into an oracle a player can sweep for the best shot, so it is a design decision for you. Target: the fidelity numbers in the acceptance criteria below.
- **For 3:** make the roof sections' own state the loudest thing in the view (sections that lose support, sections that would be left standing). Test whether a ramp relative to the house reads better than absolute load.
- **For 4:** say what the guide actually meets ("The ball meets the bench first"). Give gas bottles a key in the legend.
- **For 5:** keep the teal outline visible during the collapse, or add a one-line "expected 2, 3 came down".
- **For 6, 10 and 11:** outline the caddie's spot instead of recolouring it; add plain grey to the legend or drop it; shift teal for protan contrast; fix the small layout items.

## Acceptance criteria for moving into Phase 2

**Instrumented** (re-run `pnpm fidelity` and the device sweep):

- Of roof-dropping shots, Inspect shows at least one roof section in at least 80% (now 36%), and says "Nothing rests..." in at most 10% (now 33%).
- The caddie's claim equals what Inspect shows at the caddie's spot on 10 of 10 houses (now 2), and is within one section of the outcome on at least 9 (now 7).
- On a physical iPhone, in Safari and from the Home Screen: no control under the notch or home indicator; touching a window aims at it; caddie answer under 1 s on house 10 on a recent iPhone and under 3 s on the oldest phone you support.
- `pnpm check` and the par lines unchanged.

**Human** (3 to 5 genuinely new players, using the moderator script):

- At least 4 of 5 (or 3 of 4) explain pale vs red, the dark patch and teal correctly in their own words by the end of house 2, without being told.
- Roof predictions with Inspect on are within one section of the outcome on at least 70% of prediction probes, and beat the same player's probes without Inspect.
- At least 3 of 5 open Inspect without prompting before the end of house 2.
- At least 4 of 5 can say what the yellow means and why the caddie chose it. At most 1 of 5 uses the caddie on every shot of a house.
- At least 4 of 5 clear houses 1 to 3 within the shot budget, and nobody is stuck for more than 60 s on a misunderstanding of the interface.
- At most one moment, across all sessions, where a player concludes that Inspect or the caddie was wrong.

## Re-running the instrumented checks

```sh
pnpm fidelity     # Inspect and caddie vs what the first shot does, 10 houses
pnpm compare      # par lines, caddie-only player, off-target players
```

The device sweep, frame timing and colour scripts used for this audit were one-off and are not in the repo. The method is described in the table above.

## Addendum, 7 December 2026: Phase 2 accuracy fix (problems 1 and 2)

The findings above are left as written. Inspect and the caddie now read one shared forecast (`World.forecast`): the actual impact patch, then loss of support, then overload rounds, then gas bottles set off by the patch, by falling debris or by another blast. It is read from the structure by rule and never runs the shot. The UI now says "could fall" and "could bring down" instead of "rests on" and "leaning on".

| Metric (`pnpm fidelity`, 160 first shots, 10 houses) | Before | After | Target |
|---|---|---|---|
| Roof-dropping shots where Inspect showed a roof section | 36% (15/42) | 93% (40/43) | at least 80% |
| Roof-dropping shots where Inspect said nothing would follow | 33% | 0% (0/43) | at most 10% |
| Caddie claim equals Inspect at the caddie's spot | 2/10 | 10/10 | 10/10 |
| Caddie within one section of the outcome | 7/10 | 9/10 | at least 9/10 |
| Inspect showed roof, none fell | 6% (1/16) | 20% (10/50) | none set |
| Teal parts that fell | 87% | 71% | none set |
| Teal share of what fell beyond the patch | 8% | 62% | none set |
| Glance shots that dropped roof | 33% (6/18) | 33% (6/18) | none set |

Still open:

- The forecast is sensitive to aim. Aimed at the centre of the caddie's yellow and 0.3 m around it, Inspect matches the caddie's number on 32 of 50 aims (was 10) and is within one of the outcome on 32 (was 14).
- The caddie overstates house 9 (says 4, 2 fall) and house 5 (says 4, 3 fall).
- A player who only follows the caddie now clears 10 of 10 houses (was 9) and beats par on houses 2 to 4. This sharpens problem 8.
- Gas bottles in the teal set are counted in the note but not tinted, because they are model meshes.
- Inspect costs up to about 20 ms per aim change on houses 7 to 10 on a desktop, and the caddie up to about 1.4 s on house 10. The phone timing criterion above still needs a physical device.

Moderator note: the observation sheet now uses the new wording for teal and for the "nothing follows" line. Nothing else in the procedure changed.

## Addendum, December 2026: Inspect tiers and caddie progression

The findings above are unchanged. What changed since, measured with `pnpm fidelity` and `pnpm compare`:

- Inspect now names the first thing the ball hits (wall, gas bottle, bench, mailbox, roof tiles) and shows that object's patch. It never tells a player to aim at the house when the aim is already on it.
- Teal is split in two. Solid teal (what the hit brings down) fell 98% of the time across 650 shots. Light teal (what could follow if a gas bottle goes) fell 68%.
- The reading settles 100 ms after the aim stops moving. The same patch read two ways gave the same forecast on all 335 checks.
- The caddie points on houses 1 and 2, says where to look on houses 3 to 5, and judges the player's shot from house 6, adding which way the better shot lies when it would not keep the one lined up. On houses 3 to 5, after two shots in a row with no roof down, it sends the player to its surest spot until a shot brings roof down or the house is retried. Stars still depend only on shots.
- Before the judge's lean, a bot that followed the caddie cleared 44 of 80 runs (66 of 80 when the caddie pointed on every house). With the lean, see the bot results in [the judge playtest plan](../judge-playtest/README.md#bot-results-these-depend-on). A bot that scans with Inspect clears 10 of 10. A blind bot clears 19 of 80.

Still open: house 5 (says 4, 3 fall), house 6 (on-yellow agreement 19 of 49) and house 9 (says 4, 2 fall); readings for shots that hit a gas bottle or a bench first are weak; gas bottles in the teal set are still not tinted.
