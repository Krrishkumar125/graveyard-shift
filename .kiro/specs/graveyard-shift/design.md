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
| `server/app.ts` | Fastify routes | Zod validated body, strict, bounded values, 16 KB body limit. |

## Data model

- **Event**: `{ id, kind: metric | log | deploy, service, ts, ... }`.
- **Incident**: `{ id, seq, fingerprint, service, kind, scope, severity, status, openedAt, acknowledgedAt?, resolvedAt?, peak, evidenceIds, suppressedDetections }`. `evidenceIds` is what the M3 explainer is allowed to cite.
- **PageRequest**: `{ pageId = <incidentId>-L<level>, incidentId, level, responder, code, text, scheduledAt, ... }`. Dashes, not colons, because BullMQ rejects colons in custom job ids.

State is in memory for this checkpoint. Persistence (SQLite for the hosted demo, Postgres optional) is planned for M4, behind the same store interfaces.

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

## Known limits at this checkpoint

- The event id dedupe set grows with every accepted event. Fine for a demo run; a long running deployment needs a TTL keyed by bucket.
- Memory state only. Restarting the server forgets incidents.
- The simulator acks a fixed number of minutes after the first page reaches the inbox; real ack comes with the UI in M4.
