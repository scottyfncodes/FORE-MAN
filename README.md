<img src="public/favicon.svg" width="96" height="96" alt="FORE MAN app icon: a golf pin flying a yellow house as its flag">

# FORE MAN

Golf shots knocking down houses, as a shot-budget puzzle game for the phone browser. A worn-out driving range in West Texas, a pro in a straw hat, a caddie who has seen it all, and a street's worth of brick houses standing where the 150 marker should be.

**Play it:** https://scottyfncodes.github.io/FORE-MAN/

Add it to your iPhone Home Screen (Share → Add to Home Screen) for full-screen play. Progress is saved on the device.

## How it plays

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

## Modes

- **Play**: ten houses, each bigger than the last, from a one-storey cottage to a three-storey house 14 m wide. Each has a roof job, a shot budget and a par.
- **Daily Demo**, **Sandbox**, **Challenges**: as before.

## How it is built

- **Game layer** (`src/golf/game/`): pull-back controls, the strike's tempo (`tempo.ts`), shot quality, the reward economy and the campaign houses with their goals, budgets, par and wind.
- **Simulation** (`src/golf/sim/`): deterministic and fixed-step (120 Hz). `house.ts` lays out the house brick by brick with openings, lintels, floors, partitions, stairs, roof decks and tiles, chimney, porch, furniture and garden, and links what rests on what. `world.ts` flies the balls (wind, and a mishit's hook or slice from `strike.ts`), resolves damage (including the campaign's ball punch), solves support and load, drops loose parts as tumbling debris, and lets the house go for the finale.
- **Rendering** (`src/golf/render/`): three.js, instanced parts, pooled effects. The setting comes from `src/foreman/render/range.ts`.
- **Save**: `demo-day:golf` (version 2): stars, best shots, finds and the bag. Every attempt starts on a standing house, so house damage is not saved; old per-house damage keys are cleared on load.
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
pnpm compare      # par lines, then players per house: a human-like one (the par bot's read with a 60 ms timing error, sets the budgets), caddie followers, a scanner, a blind one
node scripts/golf/strike-look.mjs h1,h7   # phone screenshots of aiming, flight, impact, the collapse camera, the finale and a pure vs late strike (needs pnpm preview)
pnpm fidelity     # Inspect and the caddie vs what falls: first contact, on-yellow accuracy, solid vs light teal, stability
pnpm preview && pnpm smoke   # headless iPhone runs
```

Deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main`.
