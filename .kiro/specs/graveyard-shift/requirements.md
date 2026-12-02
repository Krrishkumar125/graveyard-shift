# Requirements: Graveyard Shift

## Introduction

Graveyard Shift is an on-call service that watches synthetic logs and metrics, opens an incident when something breaks, and pages the right person with a numeric code, the way a 1996 pager did. Later milestones add a grounded explanation of what broke, a retro pager inbox in the browser and a modern timeline.

The core promise is boring on purpose: **one problem, one page.** Replays, duplicate deliveries, out of order events and flaky carriers must never page someone twice for the same thing.

All data is synthetic. There are no real systems, people, phone numbers or emails anywhere in the project.

## Glossary

- **Event**: one synthetic log line, metric point or deploy record, with a unique id.
- **Bucket**: one minute of events for one service.
- **Detection**: a rule firing on a closed bucket.
- **Fingerprint**: a hash of service, incident kind and scope that names "the same problem".
- **Incident**: an open, acknowledged or resolved problem with one fingerprint.
- **Page**: one message to one responder for one escalation level of one incident.
- **Pager code**: the numeric string shown on the pager, for example `911*666*03*0007*1`.
- **Dead letter queue (DLQ)**: where a page goes after every delivery attempt failed.

## Requirements

### Requirement 1: Synthetic incident generator

**User story:** As a judge, I want to replay realistic incidents on demand, so that I can see the system work without any real infrastructure.

1. THE generator SHALL produce telemetry for five scenarios: baseline, latency spike, 5xx error burst, queue backlog and bad deploy.
2. WHEN given the same scenario and seed THE generator SHALL return identical events with identical ids.
3. THE generator SHALL keep baseline noise strictly below every detector threshold.
4. THE generator SHALL use only synthetic service names and SHALL NOT emit personal data.

### Requirement 2: Deterministic detectors

**User story:** As an on-call engineer, I want alerts to come from clear rules, so that I can trust why I was woken up.

1. THE system SHALL group events into one minute buckets per service and evaluate a bucket only after its end plus an allowed lateness has passed.
2. WHEN p95 latency is above 750 ms for 2 consecutive buckets THE system SHALL detect a latency spike.
3. WHEN the error rate is above 5% for 2 consecutive buckets THE system SHALL detect an error burst, or a bad deploy if a deploy of that service happened within the previous 15 minutes.
4. WHEN queue depth is above 200 and has risen across 3 consecutive buckets THE system SHALL detect a queue backlog.
5. IF a bucket in the window is missing THEN THE system SHALL NOT fire for that window.
6. THE severity of an incident SHALL be set by fixed rules from its kind and peak value, and SHALL NOT be set by any model.

### Requirement 3: Idempotent incidents and paging

**User story:** As an on-call engineer, I want exactly one page per problem, so that a noisy night does not become a sleepless one.

1. THE system SHALL drop any event whose id it has already accepted, for as long as an event for that minute could still be accepted. Ids are forgotten by event time after a dedupe window (default 30 minutes, never shorter than the late deploy horizon plus the lateness), so memory stays bounded on a long running service.
2. WHEN an event arrives for a bucket that was already evaluated THE system SHALL count it as late and ignore it, except as in 3.7.
3. WHILE an incident with a fingerprint is open or acknowledged THE system SHALL fold any matching detection into it instead of opening a new incident.
4. WHEN an incident is resolved and the same fault is detected again THE system SHALL open a new incident.
5. THE system SHALL give every page an idempotency key built from the incident id and escalation level, and SHALL NOT queue the same key twice.
6. FOR ANY order, duplication or replay of the events of a scenario delivered within the lateness window, THE system SHALL open the same incidents and send exactly one page per incident and level.
7. WHEN a deploy record arrives after its minute was evaluated, but no more than the deploy lookback plus the error window before the next minute to evaluate, THE system SHALL keep it as evidence and, IF an open or acknowledged error burst on the same service started within the deploy lookback after that deploy and opened after it, SHALL turn that incident into a bad deploy in place: same incident id, same pages already sent, new kind, scope and severity, the deploy cited, a `relinked` timeline entry, a fresh explanation, and the new pager code on every level not sent yet.

### Requirement 4: On-call routing and escalation

**User story:** As a team lead, I want unanswered pages to climb the chain, so that someone always picks up.

1. THE system SHALL page level 1 when an incident opens and each later level at its configured delay, default every 5 minutes.
2. WHEN an incident is acknowledged or resolved THE system SHALL stop all later levels.
3. THE pages for an incident SHALL go out in level order with no gaps and no repeats.
4. THE on-call chain SHALL be derived from a synthetic rotation and the incident time only.

### Requirement 5: Delivery retries and dead letters

**User story:** As an operator, I want a flaky carrier to be retried and a dead one to be visible, so that no page silently disappears.

1. WHEN delivery fails THE system SHALL retry with exponential backoff up to a maximum number of attempts.
2. IF every attempt fails THEN THE system SHALL put the page on a dead letter queue with the attempt count and last error.
3. THE pager inbox SHALL show a redelivered page only once.
4. THE production queue SHALL run on BullMQ with Redis or Valkey, using the page id as the job id.

### Requirement 6: Pager codes

**User story:** As someone holding a pager in 1996, I want a code I can read at a glance.

1. THE pager code SHALL contain only digits and stars and fit a 20 character numeric display.
2. THE code SHALL encode severity, incident kind, service, incident number and escalation level, and SHALL decode back to the same values.

### Requirement 7: HTTP API and judge path

1. THE server SHALL expose `GET /health`, `GET /api/scenarios` and `POST /api/simulations`.
2. THE simulation endpoint SHALL validate its input and reject unknown fields or out of range values with HTTP 400.
3. THE judge path SHALL need no login. (Hosting comes in a later milestone.)
4. THE server SHALL limit each client address to a set number of new shifts and batch simulations per 10 minutes (default 10) and of ack, resolve and fast forward calls per minute (default 120), and SHALL answer over the limit with HTTP 429, a `Retry-After` header and `{ error: "rate_limited", scope, retryAfterSec }`. Reads are not limited.
5. THE client address SHALL be the socket address unless the operator sets `TRUST_PROXY` to the number of proxy hops in front of the app; only those hops of `X-Forwarded-For` are trusted, so a forged header cannot dodge the limit.

### Requirement 8: Grounded explainer and spend cap (milestone 3)

**User story:** As the person paged at 3 am, I want one short sentence on what broke, backed by the exact lines it came from, and an honest "unknown" when the data cannot say.

1. THE explainer SHALL return either an explanation with a root cause, a summary of at most 280 characters and 2 to 12 citations, or `unknown` with a reason.
2. EVERY citation SHALL be an event id from the incident's evidence; IF any is not THEN THE system SHALL replace the answer with `unknown(invalid_output)`.
3. WHEN the metrics are not backed by at least one log line or deploy record THE explainer SHALL answer `unknown(thin_evidence)`.
4. THE explainer SHALL NOT read or change severity, and SHALL receive a read only copy of the incident.
5. THE default explainer SHALL be local and deterministic and SHALL make no network calls.
6. WHERE a model explainer is configured, THE system SHALL reserve the worst case cost before each call and SHALL refuse the call IF it could exceed USD 5 for 21 Nov to 6 Dec 2026, USD 2 per IST calendar month until 30 Jan 2027 02:30 IST, or the per day cap. After that date every call SHALL be refused.
7. IF the model call is refused, fails, or returns output that breaks the schema or the citation rule, THEN THE system SHALL fall back to the local explainer and record why.
8. AN eval suite of at least 20 scripted scenarios SHALL score detection accuracy, explanation accuracy, false pages, duplicate pages (must be 0) and p95 time to page, and SHALL fail CI if duplicate or false pages are not 0.

### Requirement 9: Interfaces (milestone 4)

1. THE web UI SHALL show a retro pager inbox and a modern incident timeline for the same incident, with ack and resolve.
2. WHEN a new page reaches the inbox THE UI SHALL beep, with more and faster beeps for higher severity, unless the user has muted it, and SHALL show the newest page.
3. THE UI SHALL decode the page on screen with the codebook legend.
4. EACH explained incident SHALL show the evidence lines it cites.
5. AN observability panel SHALL show pages sent, duplicates suppressed, retries, dead letters, time to explain and model cost per incident.
6. WHEN the user acknowledges an incident THE system SHALL stop its escalation; WHEN the user resolves it THE system SHALL close it and free its fingerprint.
7. THE layout SHALL work at phone width (390 px) and laptop width (1280 px).

### Requirement 10: Persistence (milestone 4)

1. THE system SHALL store shifts, incidents, pages, timeline entries and the spend ledger in SQLite.
2. A page id SHALL be stored at most once per shift, enforced by the database.
3. THE spend ledger SHALL survive a restart, so the caps hold across restarts.
4. THE system SHALL keep a bounded number of shifts and prune the oldest.

### Requirement 11: Show the work (milestone 6)

**User story:** As a judge with three minutes, I want to watch a noisy alert storm turn into one page and see exactly why it fired, so that I believe the promise without reading the code.

1. THE live snapshot SHALL report how many deliveries have arrived so far and the verdict of each recent delivery (accepted, duplicate, late, late deploy or invalid), keeping at most the 40 most recent in arrival order.
2. FOR ANY shift and any point in it, the deliveries received so far SHALL equal accepted plus duplicate plus late plus late deploy plus invalid.
3. THE UI SHALL show the storm as a funnel: deliveries received, unique events kept, incidents opened, pages delivered.
4. EACH incident SHALL show why it fired: the rule, its threshold and window, the peak value, and for a bad deploy the deploy it matched. The text SHALL be built only from the incident and the shared rule thresholds, never by a model.
5. EACH incident SHALL show its escalation ladder: every level with its responder, scheduled time and state (sent, waiting, or cancelled by ack or resolve), and the time left before the next level.
6. WHEN a new page reaches the inbox THE pager SHALL shake and, where the device supports it, vibrate, unless sound is muted or the user prefers reduced motion.
7. THE UI SHALL offer one button that starts the demo night: a bad deploy with a messy network and a flaky carrier.