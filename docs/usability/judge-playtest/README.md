# Playtest: the judging caddie on a phone

**Status: measures locked, targets provisional, awaiting review before the first session. Nothing here has been run with people yet.** The three measures and how each is scored are fixed. The two thresholds are provisional usability targets: approved for this playtest, not established or validated criteria. The other bars are still proposals (see [Scoring](#scoring-measures-locked-targets-provisional)).

Record each session on the [observation sheet](observation-sheet.md).

**Question:** do real players, holding their own phones, benefit from the judging caddie saying which way the better shot lies? The aim is to find out, not to prove that it works.

The bot comparison (`pnpm compare`, `pnpm judge-study`) says a player who follows the lean clears more judge houses than one who only hears the verdict. Bots read every word perfectly and tap exactly where they mean to. The playtest asks what bots cannot: whether people understand the lean, whether they act on it, and whether acting on it helps.

## Three measures, scored separately, and game performance

A result on one does not stand in for another.

1. **Comprehension.** Does the player understand the instruction? After a verdict, can they say what the caddie told them to do?
2. **Actionability.** Can the player identify and carry out the suggested action? Does the next aim they line up move the way the caddie said, and when it does, does the caddie's next reading of it improve?
3. **Actual player behaviour.** Does the instruction change their next shot or decision: re-aim, change the pull, shoot as lined up, or ask again?

**Game performance** (do they clear houses 6, 8 and 10, and in how many shots) is reported on its own, with no pass or fail. Five or six people cannot show a difference in clear rates.

## Instrumentation

Two address switches, both off by default:

| Address | What it does |
|---|---|
| `?playtest` | Keeps a record of the session in the page's memory and adds **Save playtest log** to the pause menu, which downloads it as a JSON file. |
| `?judge=plain` | The judging caddie gives its verdict without the lean. Use it with `?playtest` for comparison sessions. |

The record is never written to storage and never sent anywhere. Closing or reloading the page discards it, so **save the log before closing the tab, reloading or switching `?judge`**. `pnpm smoke` (`scripts/golf/playtest-smoke.mjs`) checks all of this: without the switches there is no record and no button; with them, storage holds nothing of the record, no request carries it, and a reload starts empty.

The site's analytics script (Pulse, `index.html`) still loads on these pages. It never sees the record, but its page view includes the address, so without an opt-out it records that a `?playtest` page was opened. **Every facilitated session adds `&pulse=ignore`.** Pulse's own script reads that switch, sends nothing, and keeps a `pulse:ignore` flag in that browser's local storage, which a private tab discards when it closes. Nothing identifies the participant and no log leaves the phone.

### What the record holds

Format `foreman-golf-playtest/1`: `started`, `saved`, `judge` (`lean` or `plain`), the screen size, and `entries`. Each entry has `t` (milliseconds since the page opened) and `type`:

| type | fields |
|---|---|
| `start` | `house`, `attempt`, `caddie` (point, explain or judge), `judge` |
| `ask` | `house`, `attempt`, `shot` (the shot being lined up), `ask` (its number since the last shot), `aim` [x, y, z] or null, `pull`, `ball` |
| `answer` | the same keys, `said` (the caddie's words), `wait` (ms from ask to answer), `stuck`; on judge houses `reach`, `read` {roof, sure}, `best` {part, roof, sure, wall}, `lean` {wall, on, across, up, and `corner` when the spot is on a side wall and the shot on the front} as worked out, and `leanSaid` (whether the words carried it) |
| `shot` | `house`, `attempt`, `shot`, `aim`, `pull`, `ball`, `asks` before it, `roof` [before, after, total], `gain`, `stuck`, `left` |
| `end` / `leave` | `house`, `attempt`, `shots`, `roof`; `end` has `cleared` |

Under `?judge=plain` the record still holds the lean the caddie would have given (`lean`, with `leanSaid: false`), so the two conditions can be scored the same way.

## What the caddie says when the best spot is on a side wall

The judge and its best spot are unchanged. Only the instruction changed, in c62172b. In about 13% of judge-house states the best spot is at the front end of a side wall, which barely shows from the tee.

| Shot lined up on the front wall | Before c62172b (wall naming) | Now (corner lean) |
|---|---|---|
| Away from that corner | "Wrong wall. Try the right one." | "Try the right corner." |
| Away from the corner, and off in height | "Wrong wall. Try the right one." | "Try the right corner, and lower." (or "and higher") |
| At the corner, off in height | "Wrong wall. Try the right one." | "Try lower." or "Try higher." |
| At the corner, close | "Wrong wall. Try the right one." | "You are close.", or the verdict keeps the shot |
| Short at this pull | pull first, then "Wrong wall. Try the right one." | pull first, then "Try the right corner." while away from it, never a height |

"Left" and "right" swap for the other wall. "At the corner" means within 0.6 m, across the wall, of a point 0.3 m in from the corner; the height is judged the same way against the spot's height. Everything else is as before: a front-wall spot never names a corner, a shot lined up on a side wall gets the usual lean, and a shot on the wrong face with a front spot still hears "Wrong wall. Try the front one."

In the log a corner lean is `lean.corner` ("left" or "right"). `across` and `up` point toward the corner point, and `across: 0` means the shot is at the corner.

## Procedure (proposed)

5 or 6 participants who have not played or seen FOREMAN, each on their own phone, about 25 minutes. Reuse the Phase 1 [moderator script](../phase1/moderator-script.md) for recruiting, consent, the intro and the moderator rules.

1. Open the game in a private tab with `?playtest&pulse=ignore` (or `?playtest&judge=plain&pulse=ignore`, see the design below).
2. House 1 as a warm-up (the caddie points there). Then houses 6, 8 and 10, unlocked for the session.
3. Up to two attempts per house, or 5 minutes, whichever comes first.
4. Comprehension probe: after the first two verdicts on each judge house that carry a lean, ask "What is the caddie telling you to do?" Write down their words. Do not correct them.
5. After each judge house: "How much did the caddie help, 1 to 5?" and "What did you do with what it said?"
6. Save the log from the pause menu before the participant leaves, and before any reload.

**Design:** within participants, the lean on two of the three judge houses and plain on the third, rotated so each house is played plain by about a third of the participants. Switching means saving the log and reopening the page with the other address, keeping `&pulse=ignore`.

### Corner verdicts: what to watch

A corner verdict ("Try the right corner." or "Try the right corner, and lower.") comes up only when the best spot is on a side wall, so a participant may hear none. When one comes up under the lean, write down:

1. **Comprehension of "Try the right corner."** Where do they look or point? If this is the first corner verdict they hear and it is not one of the scheduled probes in step 4, also ask "What is the caddie telling you to do?" and write down their words.
2. **Movement toward the corner** (actionability). Does the next aim move toward the named corner, or somewhere else (the side wall itself, the roof, the other side)?
3. **Comprehension of "…, and lower."** (or "and higher"). Do they change the height as well as moving across, or only one of the two?
4. **At the corner but still too high (or low)** (actionability). Do they reach the corner and stop there, and does the follow-up "Try lower." get acted on?
5. **Effect on the decision** (behaviour). Does the instruction change their next shot, or what they decide to do: shoot as lined up, re-aim, change the pull, or ask again?

Do not explain the corner or show where it is. Hesitation, a question to the facilitator, or a tap on the side wall itself is a finding; write it down.

These come from the log as well: an `answer` with `lean.corner` and `leanSaid: true`, then the next `answer` or `shot`. A move toward the corner is a change in the aim's x toward that side. Reaching it is a next `lean` with the same `corner` and `across: 0`. Still too high is that, with `up: -1`.

## Scoring: measures locked, targets provisional

Three kinds of bar, kept apart:

- **Provisional target:** approved for this playtest as a usability target. It is not an established or validated criterion, and meeting it does not show the lean works.
- **Proposed:** written before the sessions, not yet approved. Report the result against it; do not treat it as a target until it is approved.
- **Reported, no bar:** described, never passed or failed.

| Measure | What is scored | Source | Bar | Status |
|---|---|---|---|---|
| Comprehension | Scheduled probes paraphrased correctly (direction or wall; pull first when the shot falls short). Only **C** on the sheet counts as correct, as in Phase 1; **P** and **W** are reported. | observation sheet | at least 80% of probes | provisional target |
| Comprehension | Probes correct per participant | observation sheet | no participant below 50% | proposed |
| Comprehension | Players who believe the caddie aims or shoots for them | observation sheet | none | proposed |
| Actionability | Answers with a lean followed by an aim that moves the way it said (0.3 m or more along each axis named, or onto the named wall) | log | at least 70% | provisional target |
| Actionability | Of those, the next reading has more roof, or the caddie would keep it | log | more often than after plain verdicts by the same players | proposed |
| Behaviour | What the player did next after a verdict: re-aimed, changed the pull, shot as lined up, or asked again; lean against plain | log, observation sheet | reported, no bar | reported |
| Behaviour | Asks per shot on judge houses | log | median 4 or fewer | proposed |
| Behaviour | Helpfulness rating and "What did you do with what it said?", lean against plain | observation sheet | reported, no bar | reported |
| Performance | Houses cleared, shots per clear, roof sections per shot, lean against plain | log | reported, no bar | reported |

The 80% target measures comprehension only: whether the player can say what the instruction means. The 70% target measures actionability only: whether the next aim moves the way it said. Neither says whether the change helped, and neither is a behaviour or performance result.

If comprehension falls short of its target, actionability, behaviour and performance results are not evidence about the lean.

Corner verdicts count toward these bars like any other lean: a scheduled probe paraphrased correctly says "go to the right corner" (and lower or higher when named); following means moving 0.3 m or more toward the corner along each axis named. They are also reported on their own, as counts with the participants' words, with no bar of their own: there may be very few of them. The extra probe of a first corner verdict (see above) is reported there and does not count toward the 80% target.

## Bot results these depend on

Every bot aim now goes through the screen, the way a thumb does: the bot taps the point on an iPhone 13 screen that shows its target, through the game's own camera and `pickTarget` (`scripts/golf/players.ts`, `tap`). `NOTAP=1` reproduces the old bots for comparison. Same seeds throughout; paired sign tests on the runs only one of the two clears.

Houses 6 to 10, 24 seeds each, 120 paired runs per player (`pnpm judge-study`, `NOGRID=1`):

| Player | judge only | area after 2 misses | area after 1 miss | lean (the game now) | lean, area after 1 miss | old pointing caddie |
|---|---|---|---|---|---|---|
| loose follower, tapped, corner lean (c62172b) | 40 | 52 | 74 | 89 | 90 | 113 |
| loose follower, tapped, wall naming | 40 | 52 | 74 | 88 | 88 | 113 |
| loose follower, untapped, wall naming | 44 | 51 | 72 | 92 | 90 | 114 |
| heeding player, tapped, corner lean (c62172b) | 64 | 71 | 90 | 101 | 111 | |
| heeding player, tapped, wall naming | 64 | 71 | 90 | 100 | 113 | |
| heeding player, untapped, wall naming | 67 | 71 | 93 | 108 | 112 | |

The corner lean changes only the two lean columns. Every run of the other players is identical between the two tapped studies.

- **Corner lean against wall naming: no meaningful change for the bots.** Loose 89 against 88 (p = 1), heeding 101 against 100 (p = 1); with area after one miss, loose 90 against 88 (p = 0.69), heeding 111 against 113 (p = 0.73). This shows the change costs the bots nothing. It says nothing about whether people understand "the right corner" better than "the right one": bots read every word perfectly, and a tapping bot told "the right wall" already landed at that corner. Human clarity is unvalidated until the playtest.
- **Direction still beats judge-only on the phone.** Tapped, with the corner lean: loose 89 against 40 (p = 1.4e-9), heeding 101 against 64 (p = 2.4e-7). Against area after one miss: loose 89 against 74 (p = 0.044), heeding 101 against 90 (p = 0.099).
- **Tapping changed no player significantly** (every tapped-against-untapped pair p 0.12 or more; the largest drop, the heeding player with the lean, 108 to 100, p = 0.12). This was measured with wall naming. The untapped bots have not been rerun with the corner lean.
- **One-miss escalation still matters without the lean** (area after one miss against two: loose p = 0.002, heeding p = 0.0002). **With the lean it is mixed:** adding it does nothing for the loose follower (90 against 89, p = 1) and helps the heeding player (111 against 101, p = 0.021). With wall naming it was 113 against 100 (p = 0.004); untapped, it helped neither significantly. The old pointing caddie still clears the most (113 against 89, p = 3.9e-5; against 101, p = 0.017).
- **Side walls.** The caddie's best spot is on a side wall in 13% of judge-house states (97 of 733). The spot is not out of reach: in all 95 such states probed, it sits at the front end of that wall (0.2 to 2.1 m back from the corner), and a tap at the front corner on that side, within 0.9 m of the edge and 0.6 m of the spot's height, gives a shot the judge would keep. What failed was the old instruction: the side wall itself barely shows on screen, so "Wrong wall. Try the right one." did not say where to tap. The corner lean names the corner instead (see above). (An earlier version of this note said a tap could not reach these spots. That was wrong.)

Earlier bot numbers came from untapped bots. They are close to the tapped ones but are not used as evidence here.
