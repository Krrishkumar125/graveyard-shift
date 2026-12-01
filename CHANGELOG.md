# Changelog

## 0.5.0 (1 Dec 2026)

- Late deploy records are linked back: an open error burst becomes a bad deploy in place, keeps its pages, and the next level carries the new code (eval case E20 now passes)
- Event id dedupe is time limited per minute bucket, so memory stays flat on a long run
- Slow deploy feed switch in the pager UI and `deployDelaySec` on `POST /api/shifts`
- Per visitor rate limits on new shifts, simulations and actions, with `TRUST_PROXY` for reverse proxies
- Render Blueprint for a free web service and a deploy runbook with the judge path

## 0.4.0 (29 Nov 2026)

- Web UI: numeric pager with green LCD and beeps, codebook legend, incident timeline with cited evidence, observability panel
- Live shift API with user ack, resolve and fast forward
- SQLite storage for shifts, incidents, pages, timeline and the spend ledger
- Laptop and phone screenshots

## 0.3.0 (29 Nov 2026)

- Evidence kept for every incident
- Grounded local explainer with a strict schema and a citation check
- Spend meter with window, monthly and daily caps
- Optional model explainer for OpenAI compatible APIs, off by default
- Eval suite of 24 scenarios with a Markdown report

## 0.2.0 (24 Nov 2026)

- Seeded synthetic generator for five scenarios
- Detection pipeline with minute buckets, lateness window and event dedupe
- Threshold rules, rule based severity and fingerprints
- Incident store with fold, ack and resolve
- Escalation engine with a synthetic on-call rotation
- Delivery queues (in memory and BullMQ) with exponential backoff and a dead letter queue
- Numeric pager codebook
- Simulator, CLI replay and HTTP API
- Unit, property and Redis integration tests

## 0.1.0 (24 Nov 2026)

- Project scaffold, specs, steering, hooks and CI
