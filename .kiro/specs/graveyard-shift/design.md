# Design: Graveyard Shift

## Overview

A single Node 22 TypeScript service. The core is a set of pure, clock driven modules that the HTTP server, the CLI and the tests all share. Nothing in the core reads the wall clock or a random source directly: time comes from a `Clock` and randomness from a seeded `Rng`, so every run can be replayed exactly.

```
 generator --events--> transport --> DetectionPipeline --detections--> IncidentStore
 (seeded)             (chaos:        (minute buckets,                  (fingerprint
                       shuffle,       lateness window,                  dedupe, rules
                       duplicate,     event id dedupe)                  set severity)
                       delay)                                                | opened
                                                                             v
   PagerInbox <--deliver-- DeliveryQueue <--page requests-- EscalationEngine
   (shows each page        (memory or BullMQ: jobId =        (levels on a timer,
    id once)                page id, backoff, DLQ)            ack or resolve stops)
```

`src/sim/run.ts` wires these together on a `ManualClock` and steps it every 15 seconds. The server and CLI call the same function.

## Components

| Module | Responsibility | Key decisions |
|---|---|---|
| `domain/types.ts` | Zod schemas for events; incident and detection types | Events are validated once at the pipeline boundary. Everything inside trusts the types. |
| `generator/` | Seeded synthetic telemetry for five scenarios | Fixed start time and ids derived from scenario, seed and a counter, so output is stable byte for byte. Baseline noise is bounded below thresholds. |
| `detectors/pipeline.ts` | Buckets, lateness, event dedupe, ordered evaluation | A bucket is judged on the set of events it holds, sorted by id. Arrival order cannot matter. |
| `detectors/rules.ts` | Pure threshold rules | Gaps break consecutive windows. Bad deploy versus error burst is decided by a deploy in the 15 minute lookback. |
| `detectors/severity.ts` | Severity from kind and peak | Rules only. The explainer in M3 can describe an incident but has no write path to severity. |
| `detectors/fingerprint.ts` | `sha256(service, kind, scope)` | Scope is the deploy id for bad deploys, so two different bad deploys are two incidents. |
| `incidents/store.ts` | Open, fold, ack, resolve | One active incident per fingerprint. Resolve frees the fingerprint so a recurring fault opens a new incident. |
| `paging/escalation.ts` | Timed levels per incident | Plans are built once at open. `due(now)` hands each page out once, in level order. |
| `paging/oncall.ts` | Synthetic rotation | Daily rotation on UTC day boundaries. Handles only. |
| `paging/memory-queue.ts` | In-process queue | Same contract as BullMQ: unique job id, exponential backoff, DLQ. Used by the simulator and tests. |
| `paging/bullmq-queue.ts` | Redis backed queue | Page id is the BullMQ job id. Exhausted jobs are copied to `<name>-dead`. |
| `paging/notifiers.ts` | Pager inbox, flaky carrier | The inbox dedupes by page id, turning at least once delivery into exactly once display. |
| `pager/codes.ts` | Numeric codebook | `SEV*KIND*SVC*NNNN*L`, digits and stars, at most 20 characters. |
| `evidence/store.ts` | Bounded map of accepted events by id | The explainer only ever sees `pick(incident.evidenceIds)`. |
| `explainer/schema.ts` | Strict Zod union for explanations | A model that adds a severity field is rejected, not trusted. |
| `explainer/local.ts` | Deterministic explainer | Needs two metric points plus a log line or deploy record, otherwise `unknown(thin_evidence)`. |
| `explainer/verify.ts` | Citation check | Any citation outside the evidence discards the whole answer. |
| `explainer/model.ts` | Optional OpenAI compatible adapter | Off by default. Reserve worst case, call, commit real cost from usage. JSON mode, temperature 0, 8 s timeout. |
| `explainer/grounded.ts` | What the app calls | Model first when configured, local fallback with `modelIssue`, citation check last, time measured. |
| `spend/meter.ts` | Window, monthly and daily caps | Reservations count against caps until settled, so concurrent calls cannot overshoot. |
| `eval/` | 24 scripted scenarios, scorer, Markdown report | Report numbers are deterministic; wall clock times are bucketed. |
| `sim/shift.ts` | One night on call, step by step | Shared by the batch simulator, eval and the live API. Work is serialised so API calls and ticks never interleave. |
| `server/app.ts` | Fastify routes | Zod validated body and params, strict, bounded values, 16 KB body limit. Serves `web/dist` when built. |
| `server/shifts.ts` | Live shifts for the UI | The simulated clock runs at `speed` times real time and catches up on every read or tick, so there is no timer per shift. At most 50 live shifts; idle ones are dropped after 30 minutes. |
| `persistence/sqlite.ts` | SQLite on `node:sqlite` | Built into Node 22.13+, no native build. Migrations by `user_version`. Pages keyed by `(shift_id, page_id)` with `INSERT OR IGNORE`. Also the spend ledger. |
| `web/` | React and Vite UI | Pager with green LCD and WebAudio beeps, codebook legend, timeline with cited evidence, observability panel. Shares types and the codebook with the server. |

## Data model

- **Event**: `{ id, kind: metric | log | deploy, service, ts, ... }`.
- **Incident**: `{ id, seq, fingerprint, service, kind, scope, severity, status, openedAt, acknowledgedAt?, resolvedAt?, peak, evidenceIds, suppressedDetections }`. `evidenceIds` is what the M3 explainer is allowed to cite.
- **PageRequest**: `{ pageId = <incidentId>-L<level>, incidentId, level, responder, code, text, scheduledAt, ... }`. Dashes, not colons, because BullMQ rejects colons in custom job ids.

Live state is in memory while a shift runs. Every change is also written to SQLite through `Shift`'s `onChange` callback, so finished shifts can be listed and reloaded (`/api/history`) and the spend ledger survives restarts.

## Pager codebook

| Part | Values |
|---|---|
| Severity | `911` P1, `811` P2, `411` P3 |
| Kind | `503` error burst, `666` bad deploy, `808` latency spike, `909` queue backlog |
| Service | `01` checkout, `02` search, `03` ledger, `04` mailroom |
| Incident | 4 digits, wraps at 10000 |
| Level | 1 primary, 2 secondary, 3 final |

## Error handling

- Invalid events are counted and dropped at the pipeline boundary.
- Late events are counted and dropped. They can never reopen a closed bucket.
- Delivery errors are retried, then dead lettered with the last error message. Dead letters are surfaced in the simulation result and the CLI.
- Invalid HTTP input returns 400 with Zod issues. No stack traces are returned.

## Correctness properties (checked with fast-check)

1. **No double page.** For any scenario, seed, shuffle, duplicate rate, replay count, transient carrier failure count and ack time: incidents equal the scenario's expected kind, and the inbox has exactly one entry per incident and level. (`test/property/paging.property.test.ts`)
2. **Order independence.** The pipeline returns identical detections for the ordered stream and for any shuffle with any number of copies of each event.
3. **Late events are harmless.** With delays far beyond the lateness window there is at most one incident and still one entry per incident and level.
4. **One incident per fingerprint.** Any sequence of detections opens exactly as many incidents as distinct fingerprints, and opened plus suppressed equals detections.
5. **Escalation order.** For any ascending policy, any tick times and any ack time: levels go out as 1, 2, 3 with no gaps, never before schedule, never after ack, and with no ack every due level goes out. (`test/property/escalation.property.test.ts`)
6. **Retry and DLQ.** A page is delivered once if failures are fewer than attempts, otherwise dead lettered once, and repeated enqueues never add work. (`test/property/delivery.property.test.ts`)
7. **Codes.** Encode then decode is the identity, codes fit the display, and arbitrary strings never decode to a different code. (`test/property/codes.property.test.ts`)

## Testing strategy

- Unit tests for every module, with hand built buckets and incidents in `test/helpers/fixtures.ts`.
- Property tests for the seven properties above.
- An integration test for the BullMQ queue against a real Redis, run in CI with a Redis service container and skipped locally when `REDIS_URL` is unset.
- CI also checks that `.kiro` is tracked, scans for secrets and personal data, and checks the dash rule in files and commit messages.

## Explainer flow

```
incident opens -> evidence = pick(incident.evidenceIds) -> GroundedExplainer
   model configured?  yes -> meter.reserve(worst case) -> refused: unknown(budget) -> local fallback
                                                      -> call -> schema check -> citation check
                                                      -> grounded answer or thin_evidence: keep
                                                      -> anything else: local fallback
                      no  -> LocalExplainer -> citation check
```

Correctness properties added in milestone 3:

8. **Grounded citations.** For any scenario, seed, logging outage and chaos, every citation is in that incident's evidence and severity equals the value recorded when the incident opened. (`test/property/explainer.property.test.ts`)
9. **Nothing strange gets through.** Arbitrary model replies that survive the schema and citation check never cite outside the evidence.
10. **Spend cap.** For any sequence of reservations, commits and releases across the window and the months after, the window, monthly and daily caps all hold. (`test/property/spend.property.test.ts`)

## HTTP API

| Route | Purpose |
|---|---|
| `GET /health` | Status, version, explainer mode |
| `GET /api/scenarios`, `GET /api/codebook` | Static data for the UI |
| `POST /api/simulations` | Run a whole night at once and return the result |
| `POST /api/shifts` | Start a live shift (`scenario`, `seed`, `speed`, `chaos`, `replays`, `carrierFailures`, `dropLogs`) |
| `GET /api/shifts/:id` | Snapshot plus the evidence lines that explanations cite |
| `POST /api/shifts/:id/incidents/:incidentId/ack` and `/resolve` | User ack and resolve |
| `POST /api/shifts/:id/advance` | Jump the clock 1 to 30 minutes |
| `GET /api/history`, `GET /api/history/:id` | Stored shifts |
| `GET /api/spend` | Explainer mode and spend cap status |

Correctness properties added in milestone 4 (unit and property tested):

11. **One page row per page id.** Writing the same page twice leaves one row (`test/unit/sqlite.test.ts`).
12. **Stored equals live.** A shift reloaded from SQLite equals its live snapshot.
13. **Legend round trip.** Every valid code splits into five labelled parts that join back into the same code (`web/test/lib.test.ts`).
14. **Slow deploy feed.** For any seed, any deploy delay up to 10 minutes and any shuffle and duplication within the lateness window, a bad deploy ends as exactly one bad deploy incident, explained as a bad deploy, with one entry per incident and level (`test/property/late-deploy.property.test.ts`).

## Known limits at this checkpoint

- A restart ends live shifts. Stored shifts stay readable through `/api/history`.
- Live shifts are keyed by an unguessable id but there are no accounts. That is fine for a demo with synthetic data only.

## Late deploy records (task 24a)

A deploy feed is often slower than metrics. Before this change a deploy record that missed its minute was dropped as late, so a bad deploy was paged as a plain error burst (eval case E20). Now the pipeline keeps a late deploy record if it is recent enough to matter (deploy lookback plus the error window), adds it to the evidence and to the deploys the rules look at, and hands it to the shift. The incident store looks for an active error burst on the same service that the deploy could explain and turns it into a bad deploy in place. The incident keeps its id and the pages already sent; the escalation engine rebuilds only the levels not sent yet, so the next page shows the new code and nobody gets the same level twice. If the deploy already has its own open incident the two are left apart rather than merged.

Event id dedupe is now kept per service and per minute bucket and forgotten by event time after the dedupe window. The window is never shorter than the time in which an event can still be accepted, so a duplicate is always caught while it could still do harm, and memory stays flat on a long running service.


## Show the work (milestone 6)

The judge sees the shift through three new views, all fed by the live snapshot.

- **Storm feed.** `Shift.tick` already hands each delivery to `DetectionPipeline.ingest`, which returns a verdict. The shift now counts deliveries received and keeps a ring of the last 40 as `{ at, eventId, service, text, verdict }`. The snapshot gains `feed: { received, total, recent }`. The UI draws the funnel (received, kept, incidents, pages) and the raw rows with a verdict tag, so duplicates and late events are visible being thrown away.
- **Why it fired.** `web/src/lib/why.ts` turns an incident into the rule sentence from `THRESHOLDS` in `src/detectors/rules.ts`, the same constants the detectors use, so the text cannot drift from the rule. No model is involved.
- **Escalation ladder.** `EscalationEngine.plan(incidentId)` exposes the planned pages and how many went out. The snapshot gains `escalations: [{ incidentId, steps: [{ level, responder, scheduledAt, state }] }]` where state is `sent`, `waiting` or `cancelled`. The UI shows a countdown to the next waiting level.
- **Pager device.** The pager is drawn as a belt clip unit with a backlight key. A new page shakes it for one second and calls `navigator.vibrate` where present. Both are skipped when muted or when `prefers-reduced-motion` is set.

Correctness properties added in milestone 6:

15. **Every delivery is accounted for.** For any scenario, seed, shuffle, duplicate rate, replay count, logging outage, deploy delay and any sequence of advance points, `feed.received` equals accepted plus duplicates plus late plus late deploys plus invalid, never exceeds `feed.total`, the recent feed holds at most 40 rows in arrival order, and every pager inbox entry belongs to an incident (`test/property/feed.property.test.ts`).
16. **The ladder matches the pages.** For the same inputs and any ack time, the sent steps of each incident form a prefix of its levels, their count equals the pages queued for it, and cancelled steps appear only on acknowledged or resolved incidents (`test/property/feed.property.test.ts`).