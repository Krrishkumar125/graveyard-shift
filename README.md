# Graveyard Shift

**An on-call service that explains what broke and pages you like it is 1996.**

```
  .-----------------------.
  |  911-666-03-0001-1    |   911  urgent
  |                 BEEP  |   666  bad deploy
  '-----------------------'   03   ledger, incident 0001, level 1
```

Graveyard Shift watches logs and metrics, opens an incident when something breaks, and pages whoever is on call with a numeric code you can read at a glance. If nobody answers, the page climbs the chain. If the same problem keeps firing, or the same events arrive twice, late or out of order, you still get exactly one page.

Built for Kiroween 2026 (Resurrection: the numeric pager, back from the dead) and Homingo Hack Days Edition 01 (Automation track).

> Status: milestones 1 and 2 of 5 are done (generator, detectors, idempotent paging, escalation, retries and dead letters, property tests). The grounded explainer, the web pager and the hosted judge path are next. See [`.kiro/specs/graveyard-shift/tasks.md`](.kiro/specs/graveyard-shift/tasks.md).

## Why a pager

Modern on-call tools send a wall of text. A 1996 pager gave you about twenty digits and you learned what they meant. That constraint is the design: every page is a short code built from fixed rules, so the person waking up knows how bad it is and what broke before they open a laptop.

## Reading a page

`SEV-KIND-SVC-NNNN-L`, digits and dashes only, never more than 20 characters.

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

Requires Node 22 or newer.

```bash
npm ci
npm run replay -- --scenario bad_deploy --chaos --replays 2 --fail 2 --ack 3
```

That replays one synthetic night: a ledger deploy goes out, 500s follow, and the stream is delivered shuffled, with 40% of events sent twice, then replayed twice more. The carrier drops the first two delivery attempts. Output:

```
GRAVEYARD SHIFT  scenario=bad_deploy seed=42 expected=bad_deploy
------------------------------------------------------------
23:16:00  OPEN   inc-e516f009-1  bad_deploy P1
23:16:00  BEEP   911-666-03-0001-1  to Raven
23:19:30  ACK    inc-e516f009-1
------------------------------------------------------------
deliveries               582
eventsAccepted           175
duplicateEventsDropped   407
detectionsSuppressed     12
pagesDelivered           1
deliveryRetries          2
deadLettered             0
```

582 deliveries, one page. Drop `--ack 3` to watch it escalate to the secondary and then the final level five minutes apart. Use `--fail 9` to see pages land on the dead letter queue. Scenarios: `baseline`, `latency_spike`, `error_burst`, `queue_backlog`, `bad_deploy`.

### Run the API

```bash
cp .env.example .env    # optional, every key has a default
npm run dev
curl -s localhost:3000/health
curl -s localhost:3000/api/scenarios
curl -s -X POST localhost:3000/api/simulations \
  -H 'content-type: application/json' \
  -d '{"scenario":"error_burst","seed":7,"chaos":{"duplicateRate":0.5},"replays":2,"ackAfterMin":2}'
```

### Checks

```bash
npm run check          # typecheck, lint, .kiro check, secret scan, wording check, tests
npm run test:property  # fast-check properties only
REDIS_URL=redis://127.0.0.1:6379 npm run test:redis   # BullMQ queue against a real Redis
```

## How it keeps to one page

1. **Event ids.** Every event has an id. A seen id is dropped, so replays and duplicate deliveries do nothing.
2. **Minute buckets with a lateness window.** A bucket is judged only after its minute plus two minutes has passed, and it is judged on the set of events it holds. Arrival order cannot change the result. Anything later than that is counted as late and ignored.
3. **Fingerprints.** `sha256(service, kind, scope)` names the problem. While an incident with that fingerprint is open or acknowledged, new detections fold into it. A bad deploy's scope is its deploy id, so two bad deploys are two incidents.
4. **Page ids.** A page's id is `<incident>-L<level>`. The delivery queue (BullMQ job id in production) refuses a second copy, and the pager inbox shows a redelivered page once.
5. **Escalation plans.** Built once when the incident opens; each level is handed out once, in order, and ack or resolve stops the rest.

Each of these is backed by a property test that throws thousands of random orders, duplicates, replays, carrier failures and ack times at it. See [design.md](.kiro/specs/graveyard-shift/design.md#correctness-properties-checked-with-fast-check).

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
src/sim         runs it all on a simulated clock
src/server      Fastify API
test/           unit, property and integration tests
```

## Data

Everything is synthetic. Services, responders (Raven, Moth, Wisp, Ash, Fern, The Sexton) and pager cap codes are made up. There are no real logs, people, phone numbers or emails in this repository. No secrets are committed; `.env.example` lists key names only.

## Tools used

Runtime libraries: Fastify, Zod, pino, BullMQ (with ioredis), Redis or Valkey.

Development: TypeScript, Vitest, fast-check, ESLint with typescript-eslint, Prettier, tsx, GitHub Actions.

Models: none yet. The explainer arrives in milestone 3 and will be listed here with its provider and the spend cap.

<!-- Before submitting: list every AI coding tool actually used on this project here, as the Homingo rules require. -->

## License

[MIT](LICENSE), Krrish Kumar.
