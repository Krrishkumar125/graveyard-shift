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

What the agent did not do: change any file under `src/`, `web/` or `test/`, or any spec, steering file or hook. The `.kiro` hooks were not seen to run during this session.

## Write-up checklist (from the official rules)

- Vibe coding versus specs: which parts came from the spec and which were conversational
- Steering: which steering file changed the output, with an example
- Hooks: which hooks ran and what they caught
- Property based testing: which requirements got properties and what they caught
- MCP and powers, if used
- IDE, CLI, Web or Crew, if more than one was tried
