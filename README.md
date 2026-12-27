<img src="public/favicon.svg" width="96" height="96" alt="FORE MAN app icon: a golf pin flying a yellow house as its flag">

# FORE MAN: Demolition Golf

Golf, where every hole is a house. One ball, every swing is a stroke, and the hole is over when the whole house is down. A worn-out driving range in West Texas, a pro in a straw hat, a caddie who has seen it all, and brick houses standing where the 150 marker should be.

**Play it:** https://scottyfncodes.github.io/FORE-MAN/

Add it to your iPhone Home Screen (Share → Add to Home Screen) for full-screen play. Progress is saved on the device.

## The golf

- **A hole is a house.** Bring it down in as few strokes as you can. Damage stays between strokes. Once 60% of the structure has gone the rest lets go by itself, and the ball drops in the cup as the last of it lands. The card shows it as a putting line: a ball rolling to the cup, with a mark where it lay after each stroke.
- **Scores are golf's.** Hole in one, eagle, birdie, par, bogey and so on, ringed and boxed on a scorecard. At double par you pick up, card it and walk to the next tee.
- **Where you hit is the game.** Cracks run up the walls, and breaking one anywhere takes the whole line. Gas bottles set each other off, and a red sign on the wall marks each one indoors. Walls hold each other up at the corners: a wall that loses its corners leans, goes over in one piece and takes a brace off its neighbours, so the right two strokes bring down what the wrong six will not.
- **Three courses, all open.** The Short Course (three small houses, the caddie points, the guide shows the whole flight), The Street (nine, afternoon to sunset, wind from the fourth) and Boomtown (nine more, bigger and meaner). The daily round is three houses, the same for everybody that day. Any hole can be played on its own.
- **It is all kept.** Rounds save as you go, in the middle of a hole too, with the house as you left it. The best card on each course, the best score on each hole and today's best daily are kept on the device.
- **The caddie is optional.** Ask (C) and on the Short Course a spot lights up; on the other courses you are told where to look, why, and what the wind is doing. Inspect (X) shows the load on every part. Neither costs a stroke.

**Par is measured, not guessed.** `pnpm course` plays every hole with bots that use the real swing: a skilled one (a good but imperfect read, 18 cm of aim error, 60 ms of timing error), a casual one and one that hits any brick it likes. Par is the skilled bot's average over 24 rounds, rounded, and never under 3. A line under par is recorded for every hole in `tests/golf-course.json` and replayed by the tests, so there is always a birdie to find. It is a bot's idea of skill: real players may move a par or two.

The holes, their cracks, bottles, wind and par are in `src/golf/game/holes.ts`.

## The practice ground

What the courses grew out of, one link from the title: a free range (every ball, nothing counted), the trick shots, and the three other games below.

### House in One

The ten houses again, and the job is all of each. Nothing is timed and nothing is random: the same shot on the same house always does the same thing, so a shot found once can be played again and one that nearly worked can be made to.

- **Aim.** Drag on the house and the mark moves with the thumb, not under it: slowly for fine work, quickly to cross the wall. A tap puts it straight there.
- **Pull.** Pull back on the lawn. How far is the power (soft drops in steep and stops early, hard flies flat and goes deep) and which side is the bend, up to 48 degrees off straight. Push back up to call it off. The last pull stays as a ghost to match or better.
- **Three clubs, three shapes of damage.** *Blast* punches in and goes off as deep as it was hit. *Drill* goes through everything it is lined up with, wider where a wall is loaded, and leaves the brick round its line cracked. *Sweep* opens a chain along the wall and cuts a course out of it: openings are free, new brick stops it.
- **A house stands on its legs.** Each storey is carried by the walls and piers under it. Take some and the rest work harder, more so on the side the weight tips to. When the worst of them is past what it can hold, the storey groans and goes, and lands on the one below. The bar on the card is how far along that is.
- **Read** colours each leg by how much the house would miss it and marks the gas.
- **House in one.** Every house comes down in one shot, most of them with more than one club (`ones` in `game/demolition.ts`; each has a shot on file in `tests/demolition-ones.json` that the tests play). The best first shots on a house are chalked on its wall with how far they got. Tap one to take it up again.
- **Each house has its own brickwork**: new grey brick at one corner, across the middle, along the bottom. The answer to one is not the answer to the next.

What each club does is in `SHOT_TUNING` (`src/golf/sim/shot.ts`); par, brickwork and how hard each house holds on are in `src/golf/game/demolition.ts`.

### Dynamite Golf

A launcher beside the tee lobs sticks of dynamite toward a house and you drive a golf ball into them in the air. TEE OFF plays a round of ten houses on one bag of sticks.

- **One bag for the street.** You start with 8 sticks. Every house that comes down pays its par back, so the bag is always 8 less your score to par: a birdie is a stick up, a bogey a stick down. An empty bag with the house still standing ends the round there.
- **It carries.** The combo goes with you from house to house. When a job is done the whole crate comes out, and a PERFECT hit takes a stroke off.
- **The card.** Each house is stamped BIRDIE, PAR, BOGEY and so on, and the round ends on a golf scorecard. The save keeps a round under way, sticks already thrown included, and the best one.
- **Daily round.** Five houses on 6 sticks, the same houses and throws for everybody that day.
- **Each house throws its own way** (`mix` in `game/dynamite.ts`): slow lobs at the cottage, flat lines at the porch house, a bent launcher at Chimney Corner, crossers at the Town House, everything on the last.
- **The Street** (the page) is a house at a time, each on its own budget, with stars, records and unlocks.

- **The throw.** A launcher stands a stride to the golfer's right. Before every launch its lamp blinks twice, it beeps low, low, high, and the arm winds down; then the stick goes up and away from you toward the house and comes down through a ring on the lawn. The stick casts a shadow, and the ring is sized so the shadow touches its edge at the perfect moment to swing. The camera sits a little above and behind the golfer, so the toss reads in depth.
- **The ramp.** Slow, high lobs straight at the house first; then faster, lower line drives; then angled launches that veer to one side; and late in the street the old crossing toss from the trap houses at the corners, alternating sides. Late on there is the odd fake (the tell, a dry clunk, nothing) and the odd dud with no fuse: let a dud go and the throw is given back.
- **The swing.** Timing makes the grade: **PERFECT**, **GOOD** or **SLICED**, or a whiff. On a touch screen, flick toward where you want it to go: the flick's direction is the line and its speed is the power, and the line keeps following the thumb until the ball meets the stick. A tap, a click or the space bar is timing alone: early pulls it left, late pushes it right, and a perfect one goes at the nearest weak point still standing. Tapping in time can clear the street; flicking picks the deep targets at full power and does it in fewer. Line a flick up on a weak point and the shot goes for it.
- **The sweet spot.** A PERFECT hit is a flat rocket that punches through glass and a wall or two to go off deep inside: a 150 ms hit-stop, a camera punch, a chord and a flash. GOOD goes in shallower; SLICED is a weak lob that strays wide and comes down short. Every hit shows its predicted arc for a moment, and the readout shows where the swing fell in the timing window.
- **The house.** Each house shows one to three weak points: a cracked lintel in the front wall, a gas tank deep inside, and further down the street a support beam deep inside too. A direct hit on one brings down everything around it. Going off deep is worth more, with an INSIDE! callout. A near miss still does damage, blasts set off bottles and other sticks in reach, and GOOD-or-better hits in a row build a combo multiplier up to x2. Every hit moves the progress bar.
- **The round.** Demolish the house's share inside the throw budget. Out of throws is a fail and an instant retry on new throws. When the job is done the launcher lobs the whole crate for one free swing: hit it for the biggest blast in the game, or let it go and the house comes down anyway. One star for the job, two at par, three under it.
- **Reduce motion** turns off the hit-stop, slow motion, camera punch, shake, flashes and the collapse camera.

Every number that decides how it plays (launcher, toss shapes, timing windows, the sweet spot, blasts, depth bonus, weak points, combo and the ramp) is in `DYNAMITE_TUNING` at the top of `src/golf/sim/dynamite.ts`. Throws come from a seeded generator, so a round is deterministic for a seed and a set of swings; every attempt gets a new seed. `pnpm dynamite` plays the bots down the street (perfect, a careful human with a 60 ms timing error, a tapper, a sloppy first-timer and one that never hits) and prints the table the budgets and pars are tuned against. `node scripts/golf/dynamite-look.mjs` plays a round on an iPad with real touch flicks and saves screenshots of every beat.

### Classic

The shot-budget puzzle street: ten houses, and only the roof has to come down. The swing, the wind, Inspect and the chain reactions are the ones the courses use.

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

## How it is built

- **Demolition golf**: `game/holes.ts` is the courses; `game/course.ts` is a round (card, strokes, damage) as plain data; `sim/panels.ts` is the bracing between walls, `Fault` in `sim/house.ts` the cracks, and `World.damage()`/`restore()` puts a half-knocked-down house in the save and back; `ui/play.ts` is the hole, `ui/hole-hud.ts` the putting line and the putt, `ui/card.ts` the scorecard, `ui/clubhouse.ts` the title, courses and practice ground; `render/cracks.ts` draws the cracks and `render/signs.ts` the bottle signs.
- **House in One**: `sim/shot.ts` is the clubs and the flight that meets the mark, `sim/world.ts` flies it and breaks things, `sim/stability.ts` works out what each leg is carrying, and `sim/attempt.ts` keeps the rules. `render/shot-guide.ts` draws where the shot goes and `ui/demolition-play.ts` is the screen.
- **Dynamite Golf**: the throws, grades and charges are pure functions in `sim/dynamite.ts`; `sim/dynamite-round.ts` runs a round (calls, the one swing and its steering, aim at weak points, combo, budget, the crate); `game/round.ts` is the round (bag, card, daily) as plain data; `ui/scorecard.ts` draws the card; `game/dynamite.ts` holds each house's budget, par and mix and `game/dynamite-bots.ts` the bots; `render/dynamite.ts` draws the launcher, traps, sticks and their shadows, the contact ring, the predicted arc, the weak points and the blasts; `ui/dynamite-play.ts` is the screen. The Charge ball, the gas bottles and the sticks share one blast function in `world.ts`.
- **Game layer** (`src/golf/game/`): pull-back controls, the strike's tempo (`tempo.ts`), shot quality, the reward economy and the campaign houses with their goals, budgets, par and wind.
- **Simulation** (`src/golf/sim/`): deterministic and fixed-step (120 Hz). `house.ts` lays out the house brick by brick with openings, lintels, floors, partitions, stairs, roof decks and tiles, chimney, porch, furniture and garden, and links what rests on what. `world.ts` flies the balls (wind, and a mishit's hook or slice from `strike.ts`), resolves damage (including the campaign's ball punch), solves support and load, drops loose parts as tumbling debris, and lets the house go for the finale.
- **Rendering** (`src/golf/render/`): three.js, instanced parts, pooled effects. The setting comes from `src/foreman/render/range.ts`: `nature.ts` grows the ground and plants, `sky.ts` paints the sky and what metal and glass reflect, and `mood.ts` holds the five lights, from clear afternoon on the first house to dusk on the last. `fracture.ts` keeps track of which faces a break has laid bare and gives them a broken look: ragged corners and a small texture of torn brick, concrete, plaster and wood, baked offline by `scripts/fracture`. `weld.ts` joins still props into single draws, and `governor.ts` lowers the resolution on phones that cannot hold the frame rate.
- **Type**: Barlow Condensed for headings and Barlow for text, the wordmark's own family; Saira Stencil One on the painted signs. All self-hosted (SIL Open Font License).
- **Save**: `demo-day:golf` (version 3): the courses' rounds, best cards and hole bests in `golf`, Classic's stars, best shots, finds and the bag, a separate `dynamite` section (stars, best throws, best streak and chain per house) and a `demolition` section (House in One: fewest shots, clubs it has gone in one with, best first shots). Version 2 saves migrate with their progress untouched. Only a round of golf keeps a house's damage; every attempt at a Classic house starts on a standing one.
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
pnpm course       # every hole with four golfers: the best line a machine finds, a skilled bot (sets par), a casual one and a blind one
pnpm par          # a greedy bot plays every house for its roof, aiming off for the wind and striking pure, and records its line (sets par)
pnpm dynamite     # Dynamite Golf: four bots down the street (sets the throw budgets and pars)
pnpm round        # the bots play whole rounds of the street and the daily (sets the bag)
node scripts/golf/dynamite-look.mjs h1,h7   # Dynamite Golf iPad playtest with touch flicks, portrait and landscape screenshots (needs pnpm preview)
pnpm compare      # par lines, then players per house: a human-like one (the par bot's read with a 60 ms timing error, sets the budgets), caddie followers, a scanner, a blind one
node scripts/golf/strike-look.mjs h1,h7   # phone screenshots of aiming, flight, impact, the collapse camera, the finale and a pure vs late strike (needs pnpm preview)
pnpm fidelity     # Inspect and the caddie vs what falls: first contact, on-yellow accuracy, solid vs light teal, stability
pnpm preview && pnpm smoke   # headless iPhone runs
```

Deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main`.
