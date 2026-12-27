# FORE MAN: design notes

The game was called FOREMAN until December 2026, when it became FORE MAN. Where these notes
say FOREMAN they describe that time, and the file keeps its old name so links to it hold.

## Demolition golf (late December 2026)

The front door is golf now: a hole is a house, a swing is a stroke, the hole is over when the
whole house is down. Dynamite Golf and Classic moved to the practice ground as they were.

- **Why the whole house.** "How much roof" needed explaining on every house. "Is it down" does
  not, and it makes strokes the only number that matters.
- **Why a tipping point (40% standing).** Chasing the last brick is the worst part of any
  demolition game. Past the tipping point the rest lets go, so a hole ends on its biggest moment.
- **Why bracing.** With support alone, a wall standing on the ground stays up whatever happens
  round it, and a house came down only by being chipped away. Reading walls as panels held by their
  corners gives the player something to plan: which wall, which corner, in what order. It is worked
  out from part states only, so the forecast, the caddie and the simulation cannot disagree.
- **What strength does.** Raising `strength` can make a house easier: heavier loads snap things
  sooner once a wall goes. `brace` is the dial that makes a hole harder or easier; each hole has its own.
- **Why the putting line.** A percentage bar says how far; a ball rolling to a cup says what for.
  The threshold is the cup, so it never needs a number.
- **Par** is the average of a skilled bot (`scripts/golf/golfers.ts`). It has not been checked
  against a group of real players yet.

## Where the game was before the courses

The game is the golf shot knocking down brick houses (`src/golf`). An experiment that
replaced the houses with bare structures and a load solver (`src/foreman`, "Frame Jobs")
was tried, shipped briefly as the front door, and judged the wrong direction: knocking down
half-built frames is not as good as knocking down homes. Its setting (the West Texas range,
`src/foreman/render/range.ts`) and caddie carried over; its code, and the earlier crew game's
(`src/wreck`, most of `src/game`), were removed for 1.0. The notes below the line describe
that experiment as history.

What changed in the house game:

- **The job is the roof.** Opening a hole is not a payoff; a roof on the ground is. Each
  house's goal is a share of its roof (tiles, decks, ridge) that has to come down: all of it
  on seven houses, half on two, a third on one. A roof sits on the wall tops and on the
  ridge between the gable ends, so the puzzle is what to take away.
- **Houses stand near their limit.** `HouseSpec.strength` scales what the brick walls can
  carry. `scripts/golf/stable.tune.test.ts` measures the weakest walls each house can
  stand on untouched; each campaign house is set at or just above that, so it is stable
  until hit and close enough to the edge that the right loss spreads.
- **Ball punch.** In campaign houses a ball damages the pieces around the one it hits,
  fading with distance (`HouseSpec.punch`, 3.4). Challenges, Daily and Sandbox keep punch 1
  and strength 1, so their recorded solutions still hold.
- **Puzzle loop.** Hard shot budget, par, stars (one in budget, two at par, three under par
  or the single shot where par is one). Each attempt starts on a fresh house.
- **Par is measured.** `pnpm par` runs a greedy bot that each shot tries gas bottles, the
  solver's weak points, a grid over the front wall and points along the eaves, gables and
  ridge, keeping the one that drops the most roof. Its line is recorded in
  `tests/golf-par.json` and replayed in the tests.
- **Look.** Procedural surfaces on the existing instanced parts (`render/surface.ts`): brick
  with tonal variation and a mortar recess, tiles with a lip and weathering, timber grain.
  No extra draw calls. The setting is the West Texas range.
- **Broken faces.** When a piece goes, it and whatever it was built against show the inside of
  the material past a ragged edge (`render/fracture.ts`): fresh clay, stony concrete, chalky
  plaster, splintered pine. Render only; the simulation is untouched. The 42 KB texture is baked
  offline by `scripts/fracture` with MapSynth (MPL-2.0), which is not shipped. Before and after:
  `docs/fracture-pass/before-after.jpg`.
- **Tight walls.** Bricks keep their gap and rounded edges at the face of the wall and swell into
  each other halfway through it (`wallBox` in `render/chamfer.ts`), so an opened room is dark at
  the back instead of pricked with daylight. Drawn only: the pieces the simulation knows are the
  same size as ever.
- **Sound.** Thirteen cues rebuilt as layered synthesis (club strike, material impacts,
  masonry, glass, timber, strain, collapse, gas), plus wind on the range.
- **Caddie.** A line after every shot and on every result.

### The strike pass (December 2026)

Playtesting said the game was unsatisfying, for three reasons, each fixed here.

- **The shot took no execution.** The flight bent to whatever spot was touched and the aim
  even corrected for the wind. Now a pulse closes in on the power ring once a beat
  (`game/tempo.ts`: 1.1 s, the first beat 0.95 s after the touch). Letting go inside the
  sweet-spot band (77 ms either side) is PURE: true to the spot and 15% more damage
  (`sim/strike.ts`). Outside it the miss grows with the error: early shuts the face and
  hooks left, late opens it and slices right, with a lower, slower launch. The curve is a
  sideways acceleration until the ball first touches something, the same mechanism as the
  hook ball, so the guide predicts it exactly. Half a beat off misses the target brick by
  4 m on house 1 and 6 m on house 7. `Shot.strike` is the timing error; it is the only new
  input, so shots stay deterministic from pull, timing and wind. A shot with no strike is a
  plain hit (straight, no bonus), which keeps the recorded challenge solutions valid.
- **Wind is real.** `solveAim` solves in still air; the player aims off. Houses 1 to 3 are
  calm, then 1.7 m/s² on house 4 building to 3.0 on house 10 (about 0.25 m of drift per
  m/s² on the small houses, 0.5 m on the biggest). A flag on the range and a readout under
  Caddie show it. The bots and the caddie's search aim off with `aimOff`.
- **The forecast spoiled the outcome.** From house 4 Inspect is the load map only, the
  guide shows the first 8.5 m of the flight, and the caddie's lines carry no counts. Houses
  1 to 3 (`TEACHING_HOUSES`) keep the full guide, the solid and light teal forecast and the
  counted caddie, to teach the read.
- **The cutaway hid the payoff.** The ghost fade of the front wall is gone. Walls stay solid
  through flight, impact and collapse; you see in through the holes you knock. The interior
  is shaded darker toward the back (`render/surface.ts`, `interiorShade`) so a hole reads
  from the tee, and the shade lifts as the roof comes off and daylight gets in.
- **Payoff.** A roof section giving way eases the camera toward it with slow motion scaled to
  the size of the collapse, then back to the tee. Each section that lands gets a thud, a dust
  burst and a tick on the job bar that rises in pitch as the bar fills. When the goal is met,
  `World.letGo` takes out the ground course front to back over about a second and the
  solver brings the rest down before the result card. Unused shots score 250 each on the
  card. Reduced motion keeps the camera at the tee, skips slow motion and the wide finale
  pose, and swaps the moving pulse for a band that brightens on the beat.
- **Stars** now need clean strikes for the third: under par (or one shot at par one) with
  every shot pure.
- **Retune.** `pnpm par` aims off and strikes pure; par fell from 4 to 3 on houses 3 and 4
  (the pure punch), and held elsewhere. `pnpm compare` adds a human-like player: the par
  bot's read with a normal timing error of 60 ms (75 to 78% pure). It cleared all ten houses
  in budget in 16 of 16 runs each (a partial run at 100 ms held at 11 of 12 or better), so no
  house needed an extra shot. Budgets stay par plus two, which took houses 3 and 4 from 6
  shots to 5 with their new par.

What this pass did not deliver, from the plan it came from:

- **Hand-designed houses.** The ten houses are still the generator at different sizes. Their
  hints are rewritten around the roof, but none was rebuilt around a single idea, and there
  are ten, not thirty.
- **Three houses the bot cannot fully unroof** (Starter Cottage, Porch House, Wide Load).
  They have partial goals instead. A person may do better than the bot; that is unverified.
- **New shot shapes.** Not done. Wind and the collapse camera arrived in the strike pass
  above; hook and slice now come from the strike rather than a choice of shot.

Not verified: frame rate on a real phone, how the new sound actually sounds (it was written
without being heard), and whether it is fun.

---

## The idea

Golf shots solve buildings. You stand at the tee, touch the spot you want to hit, pull back
for power and let go. The ball is small and the building is big, so a shot only matters if
it lands on the right piece: the one whose loss (or weakening) leaves the weight above it
with nowhere to go. Everything after the ball lands is physics.

The earlier game had the right verb and the wrong buildings. Its houses were one to three
thousand loose bricks with every wall bearing load; a full-power ball into the Starter
Cottage moved the destruction meter by 0.1%. So the golf stayed and the buildings were
replaced.

| Question | Answer in FOREMAN |
| --- | --- |
| What is "match four and watch it cascade"? | A ball takes out or cracks a support. Its neighbours inherit the weight. If that is more than they can hold they crack, hesitate and fail, and hand the weight on. |
| What is the colour bomb? | Gas bottles (visible, or sealed behind a wall at the end of a yellow pipe) and the special balls sealed in marked pieces. |
| What makes a shot feel clever? | The result is out of proportion to the ball, and you can say why: "that pier was at 87% of its limit, and a crack takes up to half its strength". |
| What is the perfect shot? | KEYSTONE: one shot brings down at least half the building. The game slows, stamps it, and it is the difference between two stars and three at par. |

## Setting and voice

A worn-out driving range in West Texas, late in the day: hardpan and scrub out to the mesas,
telephone poles down the county road, a pump jack, a windmill, a pickup by the tee, range
balls nobody picked up, tumbleweeds, an armadillo. The pro wears a straw hat and a faded
shirt. The jobs are the buildings a town like that has, each with its sign still up. A
caddie comments after every shot and on every verdict: dry, unimpressed, on your side.
The tone is a long-shot golfer who would rather go for it than lay up. No character,
name or line is taken from any film.

## Rules the player learns (one per job)

1. **Deer Blind**: touch, pull, let it rip. Knock out a stilt and it goes over.
2. **Old Ranch House**: loads move. The post carrying the most is the one worth a ball.
3. **Feed Store**: a standard ball only cracks brick, and a crack costs up to half its strength. On the pier that is nearly at its limit, that is enough. Then the floor span snaps and the break runs up the building.
4. **Water Tower**: where you cut a tower decides which way it goes, and the preacher lives next door.
5. **Welding Shop**: balls bounce off steel. Gas chains, and the steel stands on brick.
6. **Filling Station**: a yellow pipe always ends at a gas bottle, even one sealed behind a wall.
7. **Starlite Motel**: concrete shrugs off a standard ball. A painted ring marks a piece with a special ball inside; the Heavy ball goes through concrete.
8. **Cattlemen's Bank**: six storeys. Find the Charge ball, then put it where the load is greatest.
9. **Grain Elevator**: eighteen metres of concrete silos on five piers near their limit, with propane underneath. The big finish.

Nothing is hidden without a tell: stress shows as cracks before anything is hit, LOADS
colours every piece by how close it is to its limit, the aim read-out says what the piece
is holding and what this shot at this power will do to it, hidden gas is at the end of a
pipe, and hidden balls are under a painted ring.

**Budget and stars.** Every job has a hard shot budget; out of shots is a fail and an
immediate retry. One star for getting it down in budget, two for par, three for beating par
or a par finish with a keystone. No timers, currencies or lives.

## Architecture

Kept from the golf game: the control scheme and its tested numbers (`src/golf/game/controls.ts`),
the golfer (`src/golf/render/models.ts`), the sound engine, and the
whole earlier game, which still runs from Settings as "Classic".

Replaced: buildings, destruction, levels and the play screen (`src/foreman/`).

| Option considered | Verdict |
| --- | --- |
| Keep the 3D brick-by-brick world and add a load model | Thousands of interchangeable bricks give a ball nothing decisive to hit, and weight paths cannot be read on a phone. |
| Full rigid-body simulation of the standing building | Jointed stacks creep and jitter, cost too much on phones, and cannot explain why something failed. |
| **Hybrid (chosen)** | A load solver owns everything that is standing. Rigid bodies exist only for what has come loose. The building faces the tee; the ball arrives through the air and strikes its face. |

- **`sim/structure.ts`, the load solver.** Weight travels down through the faces a piece
  sits on; a load between two supports is shared by the lever rule; a piece whose load
  falls outside its supports tips; a post or wall is crushed when load over bearing width
  beats its material; a span snaps where the bending moment beats its depth.
- **`sim/world.ts`, the world.** Fixed 60 Hz step, no randomness. A ball with enough energy
  punches a local hole and the rest of the piece stays standing around it; with less it
  cracks the piece and weakens it. Overloaded pieces accumulate damage at a rate set by how
  overloaded they are, which is the hesitation before a failure. Pieces with nothing under
  them become planck.js (Box2D) rigid bodies, joined into chunks so a storey falls as a
  storey. Debris landing on standing pieces feeds the solver as load, so a falling floor
  overloads the columns below. A snapped span cuts a break line up the building so the
  halves fold. Leaning debris can shove a free-standing wall over.
- **Fragmentation in three tiers.** Structure pieces (tens to low hundreds per building);
  real rubble lumps (bricks, boards, concrete chunks) spawned when a falling piece breaks,
  under a budget of 150 moving at once; and up to 1,500 drawn-only chips plus dust, which
  cost almost nothing.
- **`game/shot.ts`** is the ball flight (power sets launch speed, loft is solved to reach
  the spot, impact energy follows from impact speed). **`game/session.ts`** is the budget,
  bag, chain, score and verdict, read only from simulation events.
- **Rendering** (`render/`): three.js, one instanced draw call for the box pieces, materials
  and cracks drawn procedurally in the shader in metres, a camera that sits behind the golfer
  to aim and travels in with the ball for the collapse.

Saves: FOREMAN uses `foreman:v1`. The classic golf and crew saves are not read or written.

## What was verified, and how

- `tests/foreman.test.ts` (47 cases): solver arithmetic; ball flight lands where aimed and
  hits harder when pulled harder; every building stands at rest with every piece under its
  limit; every recorded solution clears at par for three stars with margin; identical shots
  give identical collapses and different shots give different ones; local holes; cracking;
  steel; the neighbour; hidden gas; hidden balls; running out of shots.
- The classic golf test suites still pass unchanged.
- `pnpm smoke`: a headless iPhone plays all nine jobs with the real press-and-pull
  gesture, then checks the failing path, a reload, and that classic golf still opens.

## Known limits

- Frame rate on a real phone is not measured here: this sandbox renders in software.
  Simulation cost is small and the scene is a handful of draw calls, but treat on-device
  performance as untested until someone plays it on an iPhone.
- Collapses are deterministic on one JavaScript engine. Near a boundary, engines could
  differ, so recorded solutions must clear with margin.
- The buildings are one bay deep. Shots arrive at the face; there is no shooting through
  a building into a room behind.
- Power is reach and force. A full pull is usually right; soft shots matter only when a
  full one would overshoot the job (it rarely does). Worth revisiting.
- The load model is a teaching model, not engineering.
- Whether it is fun is a question for people. Watch for: do players read the aim read-out,
  do they find LOADS unprompted, does a failed job tell them what to try next.
