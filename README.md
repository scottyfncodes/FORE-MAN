<img src="public/favicon.svg" width="96" height="96" alt="FORE MAN app icon: a golf pin flying a yellow house as its flag">

# FORE MAN: Dynamite Golf

Sticks of dynamite are thrown across a brick house like clay pigeons, and you drive a golf ball into them in the air. A worn-out driving range in West Texas, a pro in a straw hat, a caddie who has seen it all, two trap houses nailed together out of fence boards, and a street's worth of brick houses standing where the 150 marker should be.

**Play it:** https://scottyfncodes.github.io/FORE-MAN/

Add it to your iPhone Home Screen (Share → Add to Home Screen) for full-screen play. Progress is saved on the device.

## Dynamite Golf

The front door. PLAY runs down the same ten houses as Classic, with its own stars, records and unlocks.

- **The throw.** Two trap houses stand at the front corners of the yard. Throws alternate strictly left, right, left, right, and each one is called about 0.6 s ahead: the trap on that side cocks its arm and puts its flag up, FORE shows on that edge of the screen, and the caddie whistles. Every stick flies in one vertical plane just in front of the house, so what you see is where it is. Four throws: the **Lob** (high and slow, hangs at the top), the **Crosser** (flat and fast), the **Riser** (steep, dropping near the middle) and the **Skipper** (low, skips once off the lawn). On a tall screen the arcs use the sky. An unhit stick lands as a dud.
- **The swing.** Hold, aim, let go. Holding a thumb down puts up the aimer on the plane the sticks fly in, riding a little above the thumb so the stick is never under it; drag to lead the stick and the ball leaves the moment you let go. Every swing is a full one: the ball is at the plane in about 0.28 s on every house, so the lead is always the same small step. The aimer's ring is as wide as a hit reaches. One swing a throw. No wind, no hook, no special balls.
- **The hit.** Three grades by how close to the middle: **DEAD CENTER**, **SOLID** and **CLIPPED** (the stick is knocked spinning along the ball's line and goes off 0.35 s later, smaller). A solid hit reaches about twice as far as a gas bottle, and sets off any bottle or stick in reach.
- **Where you break it is the game.** At the top of its arc a stick is easy to hit and mostly strips tiles. Low, in front of a wall, a corner or a porch column, it takes out what carries the roof.
- **The fuse.** Hits in a row build the fuse meter; each step adds a little reach, up to six. From three the next throw is a double, one stick from each side crossing in front of the house: one swing, and a hit at the crossing takes both. A miss resets it, but the ball carries on and knocks a patch out of the first thing it meets. The readout says EARLY or LATE and a ring marks where the ball crossed the plane.
- **The round.** Bring the roof job down inside the throw budget. The next call comes about a second after the last throw resolves, while the rubble is still falling. Out of throws is a fail and an instant retry on new throws. When the job is done the trap lobs the whole crate for one free swing: hit it for the biggest blast in the game, miss it and the house comes down anyway, quietly. One star for the job, two at par, three under it.
- **Reduce motion** turns off the hit-stop, slow motion, shake, flashes and the collapse camera.

Throws come from a seeded generator (`src/golf/sim/dynamite.ts`), so a round is deterministic for a seed and a set of swings; every attempt gets a new seed. `pnpm dynamite` plays four bots down the street (perfect, human with a 60 ms timing error, apex-only, never-hits) and prints the table the budgets and pars are tuned against. `node scripts/golf/dynamite-look.mjs` saves phone screenshots of every beat of a round to `docs/dynamite/`.

## Classic

The shot-budget puzzle street, as it was: one link from the title, next to Daily Demo, Sandbox and Challenges.

### How it plays

- **Touch the spot, pull back, let go on the beat.** The pull sets power. While you hold it, a pulse closes in on the power ring once a beat (1.1 s). Let go while it sits in the yellow band and the strike is **PURE**: the ball flies to your spot and hits a little harder. Let go early and it hooks left; late and it slices right, by as much as you missed. Half a beat off misses the brick you aimed at by metres. Nothing is random: the same pull, timing and wind always give the same shot.
- **Wind.** The first three houses are calm. From house 4 a flag on the range and the readout under Caddie show which way it blows and how hard (up to about 13 mph on the last house). The aim does not allow for it: you aim off.
- **The guide** shows the whole flight to the first thing it touches on houses 1 to 3. From house 4 it shows only the first stretch out of the tee, so the read and the wind are yours.
- **Every house is a puzzle: bring the roof down.** The main roof is built in sections, three or four a slope. Each house asks for a number of them (all of them on most houses, fewer on the gentlest) inside a shot budget, and the bar on the job card shows each section as it falls. Out of shots short of the goal is a fail and an instant retry on a fresh house.
- **Stars.** One for reaching the goal in budget, two for doing it at par, three for beating par (or the single shot where par is one) with every shot struck pure. Par is what a careful bot manages with standard balls alone, striking every shot pure, so three stars takes the right read and clean strikes. Shots you did not need score 250 each on the result card.
- **The payoff.** The walls stay solid: you only see in through the holes you knock. When a roof section starts to go the camera eases toward it and the game slows, more for a bigger collapse, then returns to the tee. Each section that lands gets its own thud and dust, and ticks the job bar, higher as it fills. Meet the goal and the rest of the house comes down in one finale before the result card. With Reduce motion on, the camera stays at the tee and nothing slows.
- **A ball knocks a hole, not a chip.** In the campaign a standard ball takes out a patch of wall. Take the wrong patch and nothing follows. Take the bricks under a lintel, a corner, or a porch column and the load above has nowhere to go.
- **Chain reactions.** Falling pieces hit hard and heavy ones send a shock into what they land on. Red gas bottles go off a beat after they are hit and set off any bottle in reach.
- **Inspect** (X) turns the house into a load map from the live solver: pale parts carry little, orange to deep red parts are near their limit, and roof sections redden as their wall support runs out. It only ever shows while you aim; once a shot is away the house is the house. On houses 1 to 3 it also teaches the forecast: aim and a white mark shows what the ball hits first (a wall, a gas bottle, a bench), with the patch it would knock out; solid teal is what that takes down with it, light teal what could follow if a gas bottle goes. From house 4 it shows the load and nothing else: where the stress is, not what will happen.
- **Ask the caddie** (C) and the help fades as the street goes on. On the first two houses the caddie lights the spot the roof depends on most. On houses 3 to 5 it only says where to look and why. From house 6 it judges the shot you have lined up, and when it would not keep that shot it says which way the better one lies ("Try higher, and further left."), never where, and never how much will fall. In a wind the lean is read from where the ball would really cross the wall, not from your thumb. On houses 3 to 5, two shots in a row with no roof down send you to the spot whose roof comes down from the structure alone, not from a gamble on the gas. Nothing is lit unless you ask, and asking never costs a star.
- **Special balls are hidden in the bricks.** Break the right brick and a Power, Superball, Multiball, Heavy or Charge ball pops into your bag.

### Modes

- **Play**: ten houses, each bigger than the last, from a one-storey cottage to a three-storey house 14 m wide. Each has a roof job, a shot budget and a par.
- **Daily Demo**, **Sandbox**, **Challenges**: as before.

## How it is built

- **Dynamite Golf**: the throws, grades and charges are pure functions in `sim/dynamite.ts`; `sim/dynamite-round.ts` runs a round (calls, the one swing, streak, doubles, budget, the crate); `game/dynamite.ts` holds each house's budget and par and `game/dynamite-bots.ts` the bots; `render/dynamite.ts` draws the traps, sticks, tracer and blast; `ui/dynamite-play.ts` is the screen. The Charge ball, the gas bottles and the sticks share one blast function in `world.ts`.
- **Game layer** (`src/golf/game/`): pull-back controls, the strike's tempo (`tempo.ts`), shot quality, the reward economy and the campaign houses with their goals, budgets, par and wind.
- **Simulation** (`src/golf/sim/`): deterministic and fixed-step (120 Hz). `house.ts` lays out the house brick by brick with openings, lintels, floors, partitions, stairs, roof decks and tiles, chimney, porch, furniture and garden, and links what rests on what. `world.ts` flies the balls (wind, and a mishit's hook or slice from `strike.ts`), resolves damage (including the campaign's ball punch), solves support and load, drops loose parts as tumbling debris, and lets the house go for the finale.
- **Rendering** (`src/golf/render/`): three.js, instanced parts, pooled effects. The setting comes from `src/foreman/render/range.ts`.
- **Save**: `demo-day:golf` (version 3): Classic's stars, best shots, finds and the bag, and a separate `dynamite` section (stars, best throws, best streak and chain per house). Version 2 saves migrate with their progress untouched. Every attempt starts on a standing house, so house damage is not saved; old per-house damage keys are cleared on load.
- Procedural Web Audio sound. PWA manifest and service worker.

## Brand

FORE MAN is two words, in capitals, everywhere a player sees it. The repository stays `FORE-MAN`.
Until December 2026 the game was FOREMAN; save keys, data formats and `src/foreman/` keep that name on purpose.

- **Icon** (`public/favicon.svg`): a golf pin flying a house as its flag, cream and safety yellow on graphite. It is the one master: `pnpm icons` renders the PWA, maskable, Apple touch and favicon PNGs and the share card from it.
- **Wordmark** (`src/brand/wordmark.svg`): FORE over MAN on a safety-yellow rule, drawn as outlines from Barlow Condensed Black (SIL Open Font License) so it sets the same on every phone. The title screen and the share card use it.

## Development

```sh
pnpm install
pnpm dev          # local dev server
pnpm test         # vitest: physics, structure, controls, rewards, saves, every house at par, every challenge at par
pnpm typecheck    # tsc --noEmit
pnpm build        # production build to dist/
pnpm check        # all three
pnpm par          # a greedy bot plays every house for its roof, aiming off for the wind and striking pure, and records its line (sets par)
pnpm dynamite     # Dynamite Golf: four bots down the street (sets the throw budgets and pars)
node scripts/golf/dynamite-look.mjs h1,h7   # Dynamite Golf phone screenshots, portrait and landscape, to docs/dynamite (needs pnpm preview)
pnpm compare      # par lines, then players per house: a human-like one (the par bot's read with a 60 ms timing error, sets the budgets), caddie followers, a scanner, a blind one
node scripts/golf/strike-look.mjs h1,h7   # phone screenshots of aiming, flight, impact, the collapse camera, the finale and a pure vs late strike (needs pnpm preview)
pnpm fidelity     # Inspect and the caddie vs what falls: first contact, on-yellow accuracy, solid vs light teal, stability
pnpm preview && pnpm smoke   # headless iPhone runs
```

Deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main`.
