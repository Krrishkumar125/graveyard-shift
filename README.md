# Graveyard Shift

**An on-call service that explains what broke and pages you like it is 1996.**

```
  .-----------------------.
  |  911*666*03*0001*1    |   911  urgent
  |                 BEEP  |   666  bad deploy
  '-----------------------'   03   ledger, incident 0001, level 1
```

Graveyard Shift watches logs and metrics, opens an incident when something breaks, explains the likely cause with the exact events behind it, and pages whoever is on call with a numeric code you can read at a glance. If nobody answers, the page climbs the chain. If the same problem keeps firing, or the same events arrive twice, late or out of order, you still get exactly one page.

![The demo night: 89 noisy deliveries in, one page out, code 911*666*03*0001*1, why the rule fired, the cited evidence and the escalation ladder](docs/screenshots/laptop-2-paged.png)

Press **Play the demo night** and watch it happen: a ledger deploy goes out on a messy network with a flaky carrier, the **alert storm** panel tags every delivery as kept, duplicate or late, the funnel counts deliveries in against pages out, and the pager buzzes once. Open the incident to see **why it fired** (the rule, its window, the peak and the severity rule, built from the same constants the detectors use), **what the evidence says** (every cited event), and **who gets woken up** (the escalation ladder with a countdown to the next level; ACK crosses it out).

Built for Kiroween 2026 (Resurrection: the numeric pager, back from the dead) and Homingo Hack Days Edition 01 (Automation track).

**Try it:** live demo on Render's free plan (first load after a quiet spell takes about a minute while it wakes up). <!-- LIVE_URL: put the Render URL here after the first deploy --> Or run it locally in three commands, below. The [judge path](docs/DEPLOY.md#judge-path) walks through the whole thing in two minutes.

> Status: version 0.5.0. Detectors, idempotent paging, late deploy linking, the grounded explainer with a spend cap and evals, the web pager, SQLite storage, per visitor rate limits and a Render Blueprint are done. See [`.kiro/specs/graveyard-shift/tasks.md`](.kiro/specs/graveyard-shift/tasks.md).

## Why a pager

Modern on-call tools send a wall of text. A 1996 pager gave you about twenty digits and you learned what they meant. That constraint is the design: every page is a short code built from fixed rules, so the person waking up knows how bad it is and what broke before they open a laptop.

## Reading a page

`SEV*KIND*SVC*NNNN*L`, digits and stars only, never more than 20 characters.

| Part | Code | Meaning |
|---|---|---|
| Severity | `911` / `811` / `411` | P1 / P2 / P3, set by rules, never by a model |
| What broke | `503` | 5xx error burst |
| | `666` | bad deploy |
| | `808` | latency spike |
| | `909` | queue backlog |
| Service | `01` `02` `03` `04` | checkout, search, ledger, mailroom |
| Incident | `0001` | incident number |
| Level | `1` `2` `3` | primary, secondary, final escalation |

## Quick start

Requires Node 22.13 or newer. No accounts, keys or paid services.

```bash
npm ci
npm run build
npm start              # open http://127.0.0.1:3000
```

Pick a scenario, press **Start shift**, and press **+5 min** a few times to skip ahead. About four simulated minutes after the fault begins the pager beeps and shows a code. **ACK** stops the escalation; leave it and the page climbs to the next person five minutes later. Tick **Messy network** to shuffle and duplicate the event stream, **Flaky carrier** to make the first delivery attempts fail, **Logging outage** to watch the explainer say it does not know, or **Slow deploy feed** to hold deploy records back five minutes and watch an error burst turn into a bad deploy when the record finally lands.

### In the terminal

```bash
npm run replay -- --scenario bad_deploy --chaos --replays 2 --fail 2 --ack 3
```

That replays one synthetic night: a ledger deploy goes out, 500s follow, and the stream is delivered shuffled, with 40% of events sent twice, then replayed twice more. The carrier drops the first two delivery attempts. Output:

```
GRAVEYARD SHIFT  scenario=bad_deploy seed=42 expected=bad_deploy
------------------------------------------------------------
23:16:00  OPEN   inc-e516f009-1  bad_deploy P1
23:16:00  DONE   inc-e516f009-1
23:16:00  BEEP   911*666*03*0001*1  to Raven
23:16:30  DONE   inc-e516f009-1
23:19:30  ACK    inc-e516f009-1
------------------------------------------------------------
deliveries               582
eventsAccepted           175
duplicateEventsDropped   314
lateEvents               93
detectionsSuppressed     12
pagesDelivered           1
deliveryRetries          2
deadLettered             0
```

582 deliveries, one page. Drop `--ack 3` to watch it escalate to the secondary and then the final level five minutes apart. Use `--fail 9` to see pages land on the dead letter queue. Scenarios: `baseline`, `latency_spike`, `error_burst`, `queue_backlog`, `bad_deploy`.

### The API

```bash
cp .env.example .env    # optional, every key has a default
npm run dev             # API on :3000; run `npm run dev:web` too for the UI with hot reload
curl -s localhost:3000/health
curl -s -X POST localhost:3000/api/simulations \
  -H 'content-type: application/json' \
  -d '{"scenario":"error_burst","seed":7,"chaos":{"duplicateRate":0.5},"replays":2,"ackAfterMin":2}'
```

Live shifts for the UI: `POST /api/shifts`, `GET /api/shifts/:id`, `POST /api/shifts/:id/incidents/:incidentId/ack` and `/resolve`, `POST /api/shifts/:id/advance`. Stored shifts: `GET /api/history`. The full table is in [design.md](.kiro/specs/graveyard-shift/design.md#http-api).

State changing routes are rate limited per visitor: 10 new shifts or simulations per 10 minutes and 120 actions a minute by default, answered with `429` and `Retry-After` past the limit. Behind a reverse proxy set `TRUST_PROXY` to the number of proxy hops so the limit sees the real visitor.

### Deploy

`render.yaml` describes a free Render web service: no card, no database, no keys. Steps, settings, the cold start and the judge path are in [docs/DEPLOY.md](docs/DEPLOY.md). Any host that runs one long lived Node 22.13+ process works the same way: `npm ci --include=dev && npm run build`, then `npm start` with `HOST=0.0.0.0`.

### Checks

```bash
npm run check          # typecheck, lint, .kiro check, secret scan, wording check, tests
npm run eval           # 24 scripted scenarios, writes docs/eval-report.md
npm run test:property  # fast-check properties only
npm run screenshots    # after a build: laptop and phone screenshots into docs/screenshots
REDIS_URL=redis://127.0.0.1:6379 npm run test:redis   # BullMQ queue against a real Redis
```

## How it keeps to one page

1. **Event ids.** Every event has an id. A seen id is dropped, so replays and duplicate deliveries do nothing. Ids are remembered per minute bucket for 30 minutes of event time, which is longer than any event can still be accepted, so memory stays flat on a service that runs for weeks.
2. **Minute buckets with a lateness window.** A bucket is judged only after its minute plus two minutes has passed, and it is judged on the set of events it holds. Arrival order cannot change the result. Anything later than that is counted as late and ignored, with one exception: a late deploy record (below).
3. **Fingerprints.** `sha256(service, kind, scope)` names the problem. While an incident with that fingerprint is open or acknowledged, new detections fold into it. A bad deploy's scope is its deploy id, so two bad deploys are two incidents.
4. **Page ids.** A page's id is `<incident>-L<level>`. The delivery queue (BullMQ job id in production) refuses a second copy, and the pager inbox shows a redelivered page once.
5. **Escalation plans.** Built once when the incident opens; each level is handed out once, in order, and ack or resolve stops the rest.
6. **Late deploy records.** Deploy feeds are often slower than metrics. A deploy record that misses its minute is still kept if it can explain something, and an open error burst on that service that started after it becomes a bad deploy in place: same incident, same pages already sent, the deploy cited, and the next level paged with the new code.

Each of these is backed by a property test that throws thousands of random orders, duplicates, replays, carrier failures and ack times at it. See [design.md](.kiro/specs/graveyard-shift/design.md#correctness-properties-checked-with-fast-check).

## Explanations you can check

Every incident gets a short explanation: a likely cause, one sentence, and 2 to 12 citations. Citations are ids of real events the detectors kept for that incident, and the UI shows each one. The rules are strict:

- The explainer only sees the incident's own evidence.
- Any citation outside that evidence throws the whole answer away and the incident shows **unknown** instead.
- With too little evidence (for example during a logging outage) the answer is **unknown (thin evidence)**, not a guess.
- Severity comes from the rules. Explanations cannot change it.

By default a deterministic local explainer does this for free. An optional adapter for any OpenAI compatible API exists, off unless every `MODEL_*` setting is present. Each call reserves its worst case cost first against a hard cap (USD 5 for 21 Nov to 6 Dec 2026, then USD 2 a month, with daily caps) and falls back to the local explainer on any failure.

### Eval

`npm run eval` replays 24 scripted nights, including duplicated and late events, a dead carrier, logging outages and a red herring deploy. Latest [report](docs/eval-report.md):

| Detection accuracy | Explanation accuracy | False pages | Duplicate pages | Time to page p50 / p95 | Model cost |
|---|---|---|---|---|---|
| 100% | 100% | 0 | 0 | 4 / 7 min after the fault | USD 0 |

The hardest case, a bad deploy whose deploy record arrives five minutes late (E20), used to be paged as a plain error burst. Linking late deploy records back fixed it; a property test now checks every deploy delay up to ten minutes.

## Detection rules

| Kind | Fires when |
|---|---|
| Latency spike | p95 above 750 ms for 2 minutes in a row |
| Error burst | error rate above 5% for 2 minutes in a row, no recent deploy |
| Bad deploy | same as error burst, with a deploy of that service in the previous 15 minutes |
| Queue backlog | depth above 200 and rising for 3 minutes in a row |

A missing minute breaks the run, so a gap in data never pages anyone.

## Project layout

```
.kiro/          specs, steering and hooks
src/generator   seeded synthetic scenarios
src/detectors   buckets, rules, severity, fingerprints
src/incidents   incident store
src/paging      escalation, on-call rotation, delivery queues, pager inbox
src/pager       numeric codebook
src/evidence    events kept as evidence for each incident
src/explainer   schema, local and model explainers, citation check
src/spend       spend meter and caps
src/eval        scripted scenarios and the report
src/persistence SQLite storage
src/sim         runs it all on a simulated clock
src/server      Fastify API and live shifts
web/            React UI: pager, codebook, timeline, observability
test/           unit, property and integration tests
```

## Data

Everything is synthetic. Services, responders (Raven, Moth, Wisp, Ash, Fern, The Sexton) and pager cap codes are made up. There are no real logs, people, phone numbers or emails in this repository. No secrets are committed; `.env.example` lists key names only.

Shifts are stored in a local SQLite file (`DATABASE_PATH`, or `:memory:` to keep nothing). The server keeps the newest 200, and at most 50 live shifts at once.

## Tools used

Runtime: Node.js (with the built in `node:sqlite`), Fastify, @fastify/static, Zod, pino, BullMQ (with ioredis), Redis or Valkey.

Web: React, Vite, WebAudio for the beeps.

Development: TypeScript, Vitest, fast-check, Testing Library, jsdom, ESLint with typescript-eslint, Prettier, tsx, Puppeteer (core) with headless Chrome for screenshots, GitHub Actions.

Hosting: Render free web service (`render.yaml`).

Models: none by default. The explainer is local and deterministic. The optional model adapter is off and no provider is configured.

AI tools used to build it: Codex (coding), ChatGPT web (planning), Kiro (IDE agent session on 2 Dec 2026, see [docs/kiro-usage.md](docs/kiro-usage.md)).

## License

[MIT](LICENSE), Krrish Kumar.
