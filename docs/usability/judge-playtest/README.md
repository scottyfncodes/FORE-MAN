# Playtest: the judging caddie on a phone

**Status: measures locked, targets provisional. Not yet run with people. No participant session until the automated acceptance gate, including its real-device layer, has passed (see [Before the first session](#before-the-first-session)).** The three measures and how each is scored are fixed. The two thresholds, 80% comprehension and 70% actionability, are approved provisional usability targets, not established or validated criteria. Every other number is reported with no bar (see [Scoring](#scoring-measures-locked-targets-provisional)).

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
| `?playtest` | Opens houses 6, 8 and 10 on this page (see below), keeps a record of the session in the page's memory and adds **Playtest summary** to the pause menu. It shows the scores worked out from the record, house by house, and the record itself (JSON) under **The record**. |
| `?playtest=norecord` | Opens the same houses, with no record and no summary. For a participant who declines (see consent). |
| `?judge=plain` | The judging caddie gives its verdict without the lean. Works with or without `?playtest`. |

**Opening the houses.** In normal play a house opens only when the one before it is cleared, so a fresh private tab has only house 1. Under `?playtest` (either form), houses 6, 8 and 10 are open as well, and the page plays on progress of its own, kept in that tab only. The browser's own saved game is never read or written: a session on a participant's phone, private tab or not, leaves their game exactly as it was, and the same tab without `?playtest` is back on the browser's own game. Editing the address to switch `?judge` keeps the tab's progress, so the houses stay open and the title screen goes back to the house being played; closing the tab discards it. Within the tab, clearing a house moves its progress on as in normal play (clearing house 6 opens 1 to 7). That changes nothing in the procedure; the participant plays houses 1, 6, 8 and 10, picked from **The Street** on the title screen.

The record is never written to storage, never saved as a file and never sent anywhere. Closing or reloading the page discards it, so **copy the summary onto the observation sheet before closing the tab, reloading or switching `?judge`**. `pnpm smoke` (`scripts/golf/playtest-smoke.mjs`) checks this on an emulated iPhone 13: without the switches there is no record and no button; with them, the summary and the record open on screen, no file is downloaded, storage holds nothing of the record, no request carries it, and a reload starts empty. It also opens a fresh tab and checks the houses: `?playtest` opens 1, 6, 8 and 10; they stay open after switching to plain and back; `?playtest=norecord` opens them with no record or summary; without `?playtest` only house 1 is open. With a saved game already in the browser, a `?playtest` session that takes shots leaves it byte for byte as it was. `tests/golf-playtest-access.test.ts` covers the same rules in the unit tests.

**Why there is no file.** The record used to download as a JSON file. On an iPhone, Safari saves downloads to the Downloads folder in iCloud Drive unless Settings > Safari > Downloads says otherwise, so a saved log could be uploaded to the participant's iCloud. A file deleted in the Files app also stays in Recently Deleted for 30 days unless it is deleted there too. Both break the rule that logs stay on the phone and are not kept. So the record is read on screen, in the page, and never becomes a file.

The site's analytics script (Pulse, `index.html`) still loads on these pages. It never sees the record, but its page view includes the address, so without an opt-out it records that a `?playtest` page was opened. **Every facilitated session adds `&pulse=ignore`.** Pulse's own script reads that switch, sends nothing, and keeps a `pulse:ignore` flag in that browser's local storage, which a private tab discards when it closes. Nothing identifies the participant and no log leaves the phone.

### What the record holds

Format `foreman-golf-playtest/2`: `started`, `shown` (when the summary was opened), `judge` (`lean` or `plain`), the screen size, and `entries`. Each entry has `t` (milliseconds since the page opened) and `type`:

| type | fields |
|---|---|
| `start` | `house`, `attempt`, `caddie` (point, explain or judge), `judge` |
| `ask` | `house`, `attempt`, `shot` (the shot being lined up), `ask` (its number since the last shot), `aim` [x, y, z] or null, `face` (the face of the house the aim is on) or null, `pull`, `ball` |
| `answer` | the same keys, `said` (the caddie's words), `wait` (ms from ask to answer), `stuck`; on judge houses `reach`, `read` {roof, sure}, `best` {part, roof, sure, wall}, `lean` {wall, on, across, up, and `corner` when the spot is on a side wall and the shot on the front} as worked out, `leanSaid` (whether the words carried it) and `leanWould` (whether they would with the lean on) |
| `shot` | `house`, `attempt`, `shot`, `aim`, `face`, `pull`, `ball`, `asks` before it, `roof` [before, after, total], `gain`, `stuck`, `left` |
| `end` / `leave` | `house`, `attempt`, `shots`, `roof`; `end` has `cleared` |

Under `?judge=plain` the record still holds the lean the caddie would have given (`lean`, with `leanSaid: false` and `leanWould` saying whether the words would have carried it), so the two conditions are scored the same way. `face` and `leanWould` were added so that the summary can score on the phone what used to need the file.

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

5 or 6 participants who have not played or seen FORE MAN, each on their own iPhone, about 25 minutes. Reuse the Phase 1 [moderator script](../phase1/moderator-script.md) for recruiting, the intro and the moderator rules, with two changes: **no screen or voice recording** (skip setup step 3 and leave the recording question out of the intro), and the consent below in place of its recording consent.

### Consent and the record

Read this aloud before the first house, and tick the answer on the sheet:

> While you play, the game keeps a note of what you tap, what the caddie says and how each shot goes. It is kept only in this browser tab on your phone. It is not saved as a file, not uploaded and not sent to me or anyone else, and it disappears when we close the tab at the end. With your permission, when we switch settings and at the end, I would like to open a summary of it on your phone and copy some numbers onto my paper sheet: counts like how many times the aim moved the way the caddie said. I will not copy, photograph or keep the note itself. You can say no, now or at any time, and that is completely fine: we play the same way and I just take notes by hand. Is it OK for me to look at the summary on your phone?

- Ask once, and accept the first answer. Do not explain why it helps or ask again.
- **If they say no:** open the game with `?playtest=norecord&pulse=ignore` (add `&judge=plain` on the plain house). The same houses open; nothing is recorded at all and there is no summary to open. Their comprehension probes and observations are scored as usual; their actionability and log rows are marked "declined" and they are left out of the 70% denominator.
- **If they withdraw later:** close the tab at once without opening the summary, and strike out anything already copied from it.

### Reading the record on the phone

The summary is read on the participant's phone, with them there, and nothing leaves it.

1. Tap **Pause** (top left), then **Playtest summary (n)**. The summary opens over the game.
2. Copy each judge house's rows into the sheet's *Log evidence* table exactly as shown, as "n of d" rather than only the percentage (the 70% is added up across houses from the counts). Copy corner answers into the corner table, in order (their `t` is in the summary). An attempt stopped by the time limit shows as "in progress" with its shots and roof down so far.
3. To check an entry, tap **The record**: the JSON opens below and scrolls. Read it there; do not select, copy, share, screenshot or photograph it.
4. Tap **Back to the game** to carry on.

**When it is deleted:** the record exists only in the open page. Changing the address to switch condition reloads the page and discards it, so copy the summary first. At the end of the session close the private tab: in Safari, tap the tabs button, then close it (swipe it away or tap its ×). That discards the last record, the tab's game progress and Pulse's `pulse:ignore` flag. There is no file to delete and nothing in Recently Deleted. Do not reload to "check" before copying: a reload empties the record.

### Steps

1. Open the game in a private tab with `?playtest&pulse=ignore` (or `?playtest&judge=plain&pulse=ignore`, see the design below).
2. House 1 as a warm-up (the caddie points there). Then houses 6, 8 and 10, which `?playtest` opens: tap **The Street** on the title screen, or **Pause > The Street** in a house.
3. Up to two attempts per house, or 5 minutes, whichever comes first.
4. Comprehension probe: after the first two verdicts on each judge house that carry a lean, ask "What is the caddie telling you to do?" Write down their words. Do not correct them.
5. After each judge house: "How much did the caddie help, 1 to 5?" and "What did you do with what it said?"
6. With consent, open **Playtest summary** and copy the numbers onto the sheet before the participant leaves and before any reload; then close the tab.

**Design:** within participants, the lean on two of the three judge houses and plain on the third, rotated so each house is played plain by about a third of the participants. Switching means copying the summary, then editing the address in the same private tab to the other condition, keeping `&pulse=ignore`. The reload discards the record; the tab keeps the game's progress.

### Corner verdicts: what to watch

A corner verdict ("Try the right corner." or "Try the right corner, and lower.") comes up only when the best spot is on a side wall, so a participant may hear none. When one comes up under the lean, write down:

1. **Comprehension of "Try the right corner."** Where do they look or point? If this is the first corner verdict they hear and it is not one of the scheduled probes in step 4, also ask "What is the caddie telling you to do?" and write down their words.
2. **Movement toward the corner** (actionability). Does the next aim move toward the named corner, or somewhere else (the side wall itself, the roof, the other side)?
3. **Comprehension of "…, and lower."** (or "and higher"). Do they change the height as well as moving across, or only one of the two?
4. **At the corner but still too high (or low)** (actionability). Do they reach the corner and stop there, and does the follow-up "Try lower." get acted on?
5. **Effect on the decision** (behaviour). Does the instruction change their next shot, or what they decide to do: shoot as lined up, re-aim, change the pull, or ask again?

Do not explain the corner or show where it is. Hesitation, a question to the facilitator, or a tap on the side wall itself is a finding; write it down.

The summary lists each corner answer with its `t`: whether the next aim moved 0.3 m or more toward the corner (side to side only; height is not part of it, even when the verdict named one), whether the next reading was at the corner (the same `corner` with `across: 0`), and whether it was still too high (`up: -1`) or too low there.

## Scoring: measures locked, targets provisional

Two kinds of number, kept apart:

- **Provisional target:** approved for this playtest as a usability target. It is not an established or validated criterion, and meeting it does not show the lean works. There are two: 80% comprehension and 70% actionability.
- **Reported, no bar:** described, never passed or failed.

| Measure | What is scored | Source | Bar | Status |
|---|---|---|---|---|
| Comprehension | Scheduled probes paraphrased correctly (direction or wall; pull first when the shot falls short). Only **C** counts as correct; **P** and **W** are reported but do not count. | observation sheet | at least 80% of probes | provisional target |
| Comprehension | Probes correct per participant | observation sheet | reported, no bar | reported |
| Comprehension | Players who believe the caddie aims or shoots for them | observation sheet | reported, no bar | reported |
| Actionability | Lean answers followed by another aim, whose next aim moves the way it said (definition below) | log, read in the summary | at least 70% | provisional target |
| Actionability | Of those, the next reading has more roof, or the caddie would keep it; lean against plain | log | reported, no bar | reported |
| Behaviour | What the player did next after a lean answer: re-aimed, changed only the pull, shot as lined up, asked again, or nothing more on that attempt; lean against plain | log, observation sheet | reported, no bar | reported |
| Behaviour | Asks per shot on judge houses (median) | log | reported, no bar | reported |
| Behaviour | Helpfulness rating and "What did you do with what it said?", lean against plain | observation sheet | reported, no bar | reported |
| Performance | Houses cleared, shots per clear, roof sections per shot, lean against plain | log | reported, no bar | reported |

The 80% target measures comprehension only: whether the player can say what the instruction means. The 70% target measures actionability only: whether the next aim moves the way it said. Neither says whether the change helped, and neither is a behaviour or performance result.

**The 70% actionability score.** The log is authoritative; the sheet's *Follow* column is the facilitator's observation only.

- **Denominator:** lean answers followed by another aim on the same attempt. A lean answer is one whose words carry a lean (`leanSaid`; under plain, `leanWould`) and name a direction: another wall, or across, or higher or lower. The next aim is the next ask with an aim, or the shot.
- **Numerator:** those where the next aim moves at least 0.3 m in the instructed direction along each axis named, or, for "Wrong wall", is on the named wall. Across is left and right on the front and back and toward a corner, and front and back along a side wall. On a short shot the words name no height, so height is not scored.
- **Left out, reported separately:** lean answers with no aim after them on that attempt (the house ended or they left), reported as behaviour; and "You are close.", which carries a lean but names no direction to follow.
- **Plain comparison:** under `?judge=plain` the same score is worked out against the lean the caddie would have given, where its words would have carried it. The plain rate is a baseline for moving that way unprompted, not a target.
- **Next reading and next action:** the next reading is the caddie's next answer on that attempt before the next shot; a reading after the shot, or on another attempt, does not count. Re-aimed means the aim changed at all (by any amount, in any direction, with or without the pull); changed the pull means the aim stayed and the pull changed.

These four rules (no direction named, any aim change, reading before the shot, corner side to side) are pinned by `tests/golf-playtest-summary.test.ts`, including a check of every lean the caddie can give against the words it says.

If comprehension falls short of its target, actionability, behaviour and performance results are not evidence about the lean.

Corner verdicts count toward these bars like any other lean: a scheduled probe paraphrased correctly says "go to the right corner" (and lower or higher when named); following means moving 0.3 m or more toward the corner along each axis named. They are also reported on their own, as counts with the participants' words, with no bar of their own: there may be very few of them. The extra probe of a first corner verdict (see above) is reported there and does not count toward the 80% target.

## Before the first session

### Acceptance gate: automated on every pull request

The gate used to be a facilitator dry run on a physical iPhone. It is now run by machines on every pull request (`.github/workflows/device-checks.yml`), so readiness is checked by default and not assigned to a person. **No participant session is run until every layer below has passed on the commit being played, including the real-device layer.**

The core is a scripted facilitator session (`scripts/golf/facilitator/session.mjs`): the nine steps below, plus the warm-up, a lean, plain, lean rotation and the decline path, played through the game's real buttons. The participant is a script that hears only the caddie's words ("Try lower, and further left.", "Try the right corner.") and moves the aim the way a person would, sometimes following and sometimes not, re-asking, changing only the pull and shooting. The facilitator part reads the Playtest summary off the screen, fills the observation sheet from it alone, and checks every number against an independent scoring of the record shown under **The record** (`scripts/golf/facilitator/score.mjs`, written from the rules in [Scoring](#scoring-measures-locked-targets-provisional), not from the game's code). One driver interface runs it everywhere:

| Layer | Where it runs | What it establishes |
|---|---|---|
| Unit tests (`pnpm test`) | every push | The four approved scoring rules, pinned by tests. The independent scorer agrees with the game's summary on 3,000 random records and fails if any rule is broken. Every *Log evidence* column is a summary row. The matrix keeps exactly two provisional targets. No source file under `src/` can write a file, share, or reach the network. |
| Emulated iPhone 13, Chromium and WebKit (Playwright) | CI, Linux; `pnpm facilitator` locally | The whole session with real touch taps, in Chromium and in WebKit, the engine under Safari. Also: no download, new window, off-site request or request body carrying the record at any point. |
| Mobile Safari in the iOS Simulator (Apple's `safaridriver`) | CI, macOS | The same session in Mobile Safari (Safari 26.2, iOS 26.2, iPhone 17) on a simulated iPhone. Afterwards, every file of the simulated iPhone is searched for each record's unique start time, and every Downloads folder is listed. `safaridriver` delivers no input to the simulator here (its touch actions fail with "move target out of bounds" and its element clicks never arrive), so the buttons are pressed from inside the page, and the report counts every such press. Real touch taps are covered by the WebKit layer above. |
| Safari on a real iPhone (BrowserStack) | CI, when `BROWSERSTACK_USERNAME` and `BROWSERSTACK_ACCESS_KEY` are set on the repository | The same session on physical hardware. **Not yet run:** no credentials are set, so the job skips and says so. It is never counted as passed. |

The nine steps and how each is checked:

1. A fresh private tab with `?playtest&pulse=ignore`: **The Street** shows 1, 6, 8 and 10 open and the rest locked; Pulse has opted the browser out.
2. Play house 6 (ask, shoot, a corner verdict, follow it): **Pause** shows **Playtest summary (n)** and no save, download, export or share button. When the house ends, its sheet also offers the summary and **The Street**.
3. The summary is legible at phone size (text 12 px or more, nothing wider than the screen, buttons 44 px or taller), counts read "n of d (%)", and an unfinished attempt reads "in progress".
4. **The record** opens and scrolls inside the page, **Back to the game** closes the summary, and every summary row and corner note equals the independent scoring of that record. The record holds exactly what the participant heard, in order.
5. Every *Log evidence* column is filled from the summary alone, and the 70% matrix row, added up from the copied counts, equals the records.
6. Editing the address to plain in the same tab keeps houses 6, 8 and 10 open and returns to house 6. House 8 under plain carries no lean, and the summary says "Condition: plain." Switching back to the lean keeps them open; house 10 is played to its last shot.
7. `?playtest=norecord`: the houses are open, the caddie still answers, no record is kept, and there is no **Playtest summary**.
8. Nothing of any record in storage or cookies; no download, request or request body carrying it (Playwright); nothing of it anywhere on the simulated iPhone and nothing new in any Downloads folder (iOS Simulator).
9. Without `?playtest`, a fresh tab opens only house 1.

A step with no check fails the run. Screenshots of each summary and record are kept with each run's report (CI artifacts).

#### What machines cannot establish here, and why

- **Physical hardware.** Real-iPhone GPU and WebGL, the caddie's answer time on a phone's CPU, memory pressure that makes iOS reload a background tab, and how iOS Files and iCloud behave on a signed-in device. A simulator runs on a Mac's hardware, so it cannot show these. This needs a real device, not a person: the BrowserStack job does it once credentials exist. Opening an account is a cost and terms decision for the project owner; nothing here signs up for one. Until it runs, **real-device acceptance is not established**.
- **The Files app on a real iPhone.** A web automation session cannot open Files, even on BrowserStack. That step rests on evidence that holds on any device: the code has no way to write a file (unit test), no engine ever started a download, and a full search of the simulated iPhone found nothing.
- **A private tab.** WebDriver cannot open Safari's private browsing. The runs use a tab with its storage cleared, which is all a private tab changes for this page: the record only ever lives in the page's memory.
- **What only people can judge** is the playtest itself, not its readiness: whether participants understand the caddie (the C, P, W scoring), whether consent is freely given, and whether the facilitator keeps pace copying numbers. These are the session's measures and safeguards, not gate steps.

If no device service is available, the fallback is the same nine steps done by hand by a facilitator on a physical iPhone in a private Safari tab, recording the model, iOS version and each result. It is not the default.

### Also before the first session

- Print the [observation sheet](observation-sheet.md), one per participant, and fill in the rotation (which house is plain).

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
