# Playtest: the judging caddie on a phone

**Status: draft. The criteria below are proposals and are not locked. Nothing here has been run with people yet.**

**Question:** do real players, holding their own phones, benefit from the judging caddie saying which way the better shot lies? The aim is to find out, not to prove that it works.

The bot comparison (`pnpm compare`, `pnpm judge-study`) says a player who follows the lean clears more judge houses than one who only hears the verdict. Bots read every word perfectly and tap exactly where they mean to. The playtest asks what bots cannot: whether people understand the lean, whether they act on it, and whether acting on it helps.

## Three questions, scored separately

A result on one does not stand in for another.

1. **Understanding.** After a verdict, can the player say what the caddie told them to do?
2. **Usefulness.** Does the next shot they line up move the way the caddie said? When it does, does the caddie's next reading of it improve?
3. **Game performance.** Do they clear houses 6, 8 and 10, and in how many shots?

Performance is descriptive. Five or six people cannot show a difference in clear rates, so no performance number is a pass or fail on its own.

## Instrumentation

Two address switches, both off by default:

| Address | What it does |
|---|---|
| `?playtest` | Keeps a record of the session in the page's memory and adds **Save playtest log** to the pause menu, which downloads it as a JSON file. |
| `?judge=plain` | The judging caddie gives its verdict without the lean. Use it with `?playtest` for comparison sessions. |

The record is never written to storage and never sent anywhere. Closing or reloading the page discards it, so **save the log before closing the tab, reloading or switching `?judge`**. `pnpm smoke` (`scripts/golf/playtest-smoke.mjs`) checks all of this: without the switches there is no record and no button; with them, storage holds nothing of the record, no request carries it, and a reload starts empty.

The site's analytics script (Pulse, `index.html`) still loads on these pages. It never sees the record, but its page view includes the address, so it records that a `?playtest` page was opened.

### What the record holds

Format `foreman-golf-playtest/1`: `started`, `saved`, `judge` (`lean` or `plain`), the screen size, and `entries`. Each entry has `t` (milliseconds since the page opened) and `type`:

| type | fields |
|---|---|
| `start` | `house`, `attempt`, `caddie` (point, explain or judge), `judge` |
| `ask` | `house`, `attempt`, `shot` (the shot being lined up), `ask` (its number since the last shot), `aim` [x, y, z] or null, `pull`, `ball` |
| `answer` | the same keys, `said` (the caddie's words), `wait` (ms from ask to answer), `stuck`; on judge houses `reach`, `read` {roof, sure}, `best` {part, roof, sure, wall}, `lean` {wall, on, across, up} as worked out, and `leanSaid` (whether the words carried it) |
| `shot` | `house`, `attempt`, `shot`, `aim`, `pull`, `ball`, `asks` before it, `roof` [before, after, total], `gain`, `stuck`, `left` |
| `end` / `leave` | `house`, `attempt`, `shots`, `roof`; `end` has `cleared` |

Under `?judge=plain` the record still holds the lean the caddie would have given (`lean`, with `leanSaid: false`), so the two conditions can be scored the same way.

## Procedure (proposed)

5 or 6 participants who have not played or seen FOREMAN, each on their own phone, about 25 minutes. Reuse the Phase 1 [moderator script](../phase1/moderator-script.md) for recruiting, consent, the intro and the moderator rules.

1. Open the game in a private tab with `?playtest` (or `?playtest&judge=plain`, see the design below).
2. House 1 as a warm-up (the caddie points there). Then houses 6, 8 and 10, unlocked for the session.
3. Up to two attempts per house, or 5 minutes, whichever comes first.
4. Understanding probe: after the first two verdicts on each judge house that carry a lean, ask "What is the caddie telling you to do?" Write down their words. Do not correct them.
5. After each judge house: "How much did the caddie help, 1 to 5?" and "What did you do with what it said?"
6. Save the log from the pause menu before the participant leaves, and before any reload.

**Design:** within participants, the lean on two of the three judge houses and plain on the third, rotated so each house is played plain by about a third of the participants. Switching means saving the log and reopening the page with the other address.

## Criteria (draft, to be locked before the first session)

| Question | Measure | Source | Proposed bar |
|---|---|---|---|
| Understanding | Probed verdicts paraphrased correctly (direction or wall; pull first when the shot falls short) | moderator notes | at least 80% of probes, and no participant below 50% |
| Understanding | Players who believe the caddie aims or shoots for them | moderator notes | none |
| Usefulness | Answers with a lean followed by an aim that moves the way it said (0.3 m or more along each axis named, or onto the named wall) | log | at least 70% |
| Usefulness | Of those, the next reading has more roof, or the caddie would keep it | log | more often than after plain verdicts by the same players |
| Usefulness | Asks per shot on judge houses | log | median 4 or fewer |
| Usefulness | Helpfulness rating, lean against plain | self-report | reported, no bar |
| Performance | Houses cleared, shots per clear, roof sections per shot, lean against plain | log | reported, no bar |

If understanding fails, usefulness and performance results are not evidence about the lean.

## Bot results these depend on

Every bot aim now goes through the screen, the way a thumb does: the bot taps the point on an iPhone 13 screen that shows its target, through the game's own camera and `pickTarget` (`scripts/golf/players.ts`, `tap`). `NOTAP=1` reproduces the old bots for comparison. Same seeds throughout; paired sign tests on the runs only one of the two clears.

Houses 6 to 10, 24 seeds each, 120 paired runs per player (`pnpm judge-study`, `NOGRID=1`):

| Player | judge only | area after 2 misses | area after 1 miss | lean (the game now) | lean, area after 1 miss | old pointing caddie |
|---|---|---|---|---|---|---|
| loose follower, tapped | 40 | 52 | 74 | 88 | 88 | 113 |
| loose follower, untapped | 44 | 51 | 72 | 92 | 90 | 114 |
| heeding player, tapped | 64 | 71 | 90 | 100 | 113 | |
| heeding player, untapped | 67 | 71 | 93 | 108 | 112 | |

- **Direction still beats judge-only on the phone.** Tapped, the lean against judge-only: loose 88 against 40 (p = 4.5e-9), heeding 100 against 64 (p = 7.3e-7).
- **Tapping changes no player significantly** (every tapped-against-untapped pair p 0.12 or more). The largest drop is the heeding player with the lean, 108 to 100 (p = 0.12).
- **One-miss escalation still matters without the lean** (area after one miss against two: loose p = 0.002, heeding p = 0.0002). **With the lean it is mixed:** adding it does nothing for the loose follower (18 runs each way, p = 1) and helps the heeding player (113 against 100, p = 0.004). Untapped, it helped neither significantly. The old pointing caddie still clears the most.
- **Side walls.** The caddie's best spot is on a side wall in 13% of judge-house states (97 of 733), and then the lean says "Wrong wall. Try the right one." The spot is not out of reach: in all 95 such states probed, it sits at the front end of that wall (0.2 to 2.1 m back from the corner), and a tap at the front corner on that side, within 0.9 m of the edge and 0.6 m of the spot's height, gives a shot the judge would keep. What fails is the instruction: the side wall itself barely shows on screen, so "the right one" does not say where to tap. (An earlier version of this note said a tap could not reach these spots. That was wrong.) The heeding player's drop under tapping, 108 to 100 (p = 0.12), is not explained by this: told "the right wall", a tapping bot already lands at that corner, and sending it to the corner by name changes nothing for the bots (89 and 101, against 88 and 100).

Earlier bot numbers came from untapped bots. They are close to the tapped ones but are not used as evidence here.
