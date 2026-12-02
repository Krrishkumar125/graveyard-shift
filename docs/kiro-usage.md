# How Kiro is used in Graveyard Shift

Working notes for the Kiroween write-up. Only record what actually happened in Kiro sessions. Files under `.kiro/` are not counted as evidence of Kiro use on their own; only the dated log below is.

## Built before any logged Kiro session

Everything up to tag `v0.5.0` (commit `8a15dc2`, 1 Dec 2026) was built before the first session in the log below. The author used Codex for that work and ChatGPT web for planning. Git history for that period, 24 Nov to 1 Dec 2026:

- 24 Nov: MIT license, generator, detectors, one page per incident, pager codes.
- 29 Nov: evidence store, grounded local explainer and citation check, optional model explainer behind the spend cap, the 24 scenario eval, SQLite storage, live shifts, the web pager UI, screenshots, release 0.4.0.
- 1 Dec: late deploy records linked back to open error bursts (fixed eval case E20), per client rate limits, slow deploy feed switch, Render Blueprint, release 0.5.0.

The specs, steering files and hooks in `.kiro/` were committed during that period. This log makes no claim about which tool wrote them.

## What is in `/.kiro`

- `specs/graveyard-shift/requirements.md`: user stories with EARS style acceptance criteria, numbered so tasks and tests can point at them.
- `specs/graveyard-shift/design.md`: architecture, data model, error handling and seven correctness properties that map one to one onto the fast-check tests in `test/property/`.
- `specs/graveyard-shift/tasks.md`: the milestone task list, checked off as work lands.
- `steering/`: product rules (one problem, one page; rules set severity), stack, structure, TypeScript style, security and synthetic data, the model spend cap, git wording and the pager codebook.
- `hooks/`: tests on save, secret scan on save, a blocking pre tool hook that stops writes to `.env`, a wording check when the agent stops, and the eval run on detector or explainer changes.

## Session log

| Date (IST) | Surface | What was done | Outcome |
|---|---|---|---|
| 2 Dec 2026, about 19:00 | Kiro IDE, agent chat | Cloned the public repo at `v0.5.0` onto a Windows machine, ran `npm ci`, `npm run check` and `npm run eval`, compared the eval report history, tried to read the Kiroween rules, then edited docs and Git settings (details below). | Checks and eval pass on `v0.5.0`. Found and fixed a Windows line ending failure. No product code changed. |
| 2 Dec 2026, about 19:20 to 20:30 | Kiro IDE, agent chat with two research sub-agents | Researched past winners and this year's entries, wrote requirement 11 with design and tasks first, then built milestone 6 (storm feed, why it fired, escalation ladder, pager buzz and backlight, demo night button) with a new property test (details below). | Tasks 32 to 40 done. Tests went from 182 to 192 passing. Eval results unchanged. |

### 2 Dec 2026 session, in detail

What the agent did, in order:

1. Found `Krrishkumar125/graveyard-shift` through the GitHub API and cloned it. The working tree was `v0.5.0`, nothing newer.
2. Ran `npm run check` on Windows. It failed at `prettier --check` with style warnings on 107 files. The cause was Git's `core.autocrlf=true` turning every LF into CRLF on checkout, while Prettier expects LF. After checking the files out again with LF endings, `npm run check` passed: typecheck, lint, `.kiro` tracking check, secret scan, wording check, and 182 tests passed with 3 skipped (the Redis integration tests, which need `REDIS_URL`).
3. Added `.gitattributes` with `* text=auto eol=lf` so a fresh clone on Windows gets LF endings and `npm run check` passes without changing Git settings.
4. Ran `npm run eval` on `v0.5.0`. The regenerated `docs/eval-report.md` was byte for byte the committed one: 24 scenarios, detection 100%, explanation 100%, 0 false pages, 0 duplicate pages, time to page p50 4 min and p95 7 min, model cost USD 0.
5. Diffed the report between `v0.4.0` (commit `76c799f`) and `v0.5.0`. At `v0.4.0` detection was 95.8% and explanation 95.2%, because E20 (bad deploy with a deploy record five minutes late) was paged as an error burst. Any demo footage recorded before 1 Dec shows those older numbers.
6. Tried to fetch https://kiroween.devpost.com/rules. The page returned HTTP 403 to the agent, so rule text came only from search result snippets.
7. Rewrote this file and added the tool list to the README.
8. Ran the README's terminal example (`npm run replay -- --scenario bad_deploy --chaos --replays 2 --fail 2 --ack 3`). Deliveries (582), accepted events (175) and pages (1) matched the README, but the README said 407 duplicates dropped where `v0.5.0` prints 314 duplicates plus 93 late events. Updated the README sample to the real output.

In this first part the agent did not change any file under `src/`, `web/` or `test/`, or any spec, steering file or hook.

### 2 Dec 2026 session, part 2: milestone 6, built spec first

The owner asked to research past winners and competitors and make the entry stronger. What happened, in order:

1. **Research in parallel.** Kiro ran two sub-agents at once. One looked at Kiroween 2025 winners and the 2026 rules, the other at 2026 entries. Devpost pages returned 403, so findings came from search snippets, dev.to posts, GitHub READMEs and an AWS Japan blog summary of the 2026 rules. Findings that shaped the work:
   - Judging (per the AWS Japan summary, not read from Devpost directly): five criteria at 20% each, including Design ("a cohesive product rather than a tech prototype") and Presentation.
   - No other pager or beeper entry was found. Teletext had at least four.
   - The closest overlap is an incident postmortem tool in the Costume Contest whose UI lets you click an event and see its evidence chain.
   - Strong entries draw a physical device, use sound, and put hard numbers on screen.
2. **Spec before code.** Requirement 11 (seven EARS style criteria), a design section with properties 15 and 16, and tasks 32 to 40 were written into `.kiro/specs/graveyard-shift/` before any code changed.
3. **Backend.**
   - `EscalationEngine.plan()` returns a read only copy of an incident's planned pages.
   - `Shift` now records the verdict of every delivery and keeps the last 40.
   - The snapshot gains `feed` (received, total, recent) and `escalations` (each level with responder, time and state).
   - Severity thresholds moved into an exported `SEVERITY_THRESHOLDS` constant, so the UI text and the rule share one source. Behaviour is unchanged.
4. **Property test first, and checked that it bites.** `test/property/feed.property.test.ts` covers properties 15 and 16. Each case is a random scenario, seed, shuffle, duplicate rate, replay count, logging outage, deploy delay, ack time and series of clock steps, with the invariants checked at every step.
   - It passed on the real code.
   - The agent then injected an off by one into the ladder state (`i <= plan.sent`). fast-check failed with a shrunk counterexample (`queue_backlog`, seed 0, steps 1, 11 and 7 minutes) and the change was reverted.
5. **UI.**
   - `Storm.tsx`: the alert storm funnel and the raw feed with KEPT, DUP and LATE tags.
   - `why.ts` and the "why it fired" block in the timeline.
   - `Ladder.tsx`: escalation ladder with a countdown.
   - Pager: belt clip, LIGHT key for the backlight, a one second shake and `navigator.vibrate` on a new page. Both are skipped when muted or when reduced motion is set.
   - **Play the demo night** button.
   - `web/test/show-the-work.test.tsx` adds 9 UI tests.
6. **What the checks caught.**
   - `npm run check` lint failed on four issues in the new code: an unnecessary type assertion (twice), a void returning arrow, and a spread of `navigator` in a test. All were fixed.
   - The agent then built the app and drove it in headless Chrome with `scripts/capture-screens.mjs`, which now presses the demo night button. Reading the screenshots turned up three problems the tests had missed:
     - The window read "23:12 to 23:16" when the rule looks at two minutes. It now says "23:12:00 to 23:14:00, judged at 23:16:00 once late events had time to arrive".
     - The peak showed 22.6% while the explanation said 23%. Both now round the same way.
     - On a phone the four control buttons were squeezed into one row. The demo button now takes its own row.
7. **Eval.** `npm run eval` still reports 24 scenarios, 100% detection and explanation, 0 false and 0 duplicate pages, p50 4 and p95 7 minutes. The only change in one run was the wall clock "time to explain" line (under 1 ms versus under 10 ms), so the committed report was kept.

The `.kiro` hooks were not seen to run during either part of this session.

## Write-up checklist (from the official rules)

- Vibe coding versus specs: which parts came from the spec and which were conversational
- Steering: which steering file changed the output, with an example
- Hooks: which hooks ran and what they caught
- Property based testing: which requirements got properties and what they caught
- MCP and powers, if used
- IDE, CLI, Web or Crew, if more than one was tried
