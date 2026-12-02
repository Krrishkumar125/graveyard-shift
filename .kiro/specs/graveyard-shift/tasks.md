# Tasks: Graveyard Shift

Status as of 29 Nov 2026. Checked items are in the tree with passing tests.

## Milestone 1: scaffold, specs and checks

- [x] 1. Write requirements, design and tasks in `.kiro/specs/graveyard-shift/`
- [x] 2. Steering for product, stack, structure, TypeScript style, security, spend cap, git wording and pager codes
- [x] 3. Hooks: tests on save, secret scan on save, block writes to `.env`, wording check when the agent stops, evals on detector or explainer changes
- [x] 4. Node 22 TypeScript project with strict compiler settings, ESLint (type checked) and Prettier
- [x] 5. `.gitignore` that ignores `.env`, `node_modules` and build output but never `.kiro`; `.env.example` with key names only
- [x] 6. CI workflow: install, typecheck, lint, `.kiro` tracked check, secret scan, wording check, unit and property tests, Redis integration test, build
- [x] 7. Fastify server with `/health`, config validated by Zod
- [ ] 8. CI green on GitHub (needs the public repo; requirement 7)

## Milestone 2: synthetic incidents, detectors and idempotent paging

- [x] 9. Seeded generator for baseline, latency spike, error burst, queue backlog and bad deploy (requirement 1)
- [x] 10. Detection pipeline with minute buckets, lateness, event dedupe and invalid event handling (requirements 2.1, 3.1, 3.2)
- [x] 11. Threshold rules and rule based severity (requirements 2.2 to 2.6)
- [x] 12. Fingerprints and the incident store with fold, ack and resolve (requirements 3.3, 3.4)
- [x] 13. Escalation engine and synthetic on-call rotation (requirement 4)
- [x] 14. Memory delivery queue with backoff and DLQ, pager inbox, flaky carrier (requirement 5.1 to 5.3)
- [x] 15. BullMQ delivery queue with integration test (requirement 5.4)
- [x] 16. Pager codebook with encode and decode (requirement 6)
- [x] 17. Simulator that wires it all on a manual clock; CLI `npm run replay`; `POST /api/simulations` (requirement 7)
- [x] 18. Property tests: no double page, order independence, late events, one incident per fingerprint, escalation order, retry and DLQ, codes (requirement 3.6, 4.3)

## Milestone 3: grounded explainer, spend cap and evals

- [x] 19. Explanation schema (strict Zod): `explained { rootCause, summary <= 280, citations 2 to 12 }` or `unknown { reason, summary }` (requirement 8.1)
- [x] 20. Evidence store in the pipeline and a deterministic local explainer, used by default (requirement 8.1)
- [x] 21. Citation check: any citation outside `incident.evidenceIds` turns the answer into `unknown(invalid_output)` (requirement 8.1)
- [x] 22. Spend meter: USD 5 for 21 Nov to 6 Dec 2026, USD 2 per IST calendar month after, per day caps, reserve then commit, refuse path tested (requirement 8.2)
- [x] 23. Optional model explainer for any OpenAI compatible API, off unless fully configured, worst case reserved before each call, falls back to local (requirement 8.2)
- [x] 24. Eval suite of 24 scripted scenarios, `npm run eval`, report in `docs/eval-report.md`, eval step in CI (requirement 8.3)
- [x] 24a. Late deploy records are linked back to an open error burst, which becomes a bad deploy in place (E20 now passes). Event id dedupe is time limited per minute bucket (requirements 3.1, 3.7)

## Milestone 4: pager UI, timeline, observability

- [x] 25. React and Vite app in `web/`: retro pager inbox with beeps and the codebook legend (requirements 9.1 to 9.3)
- [x] 26. Modern incident timeline with cited evidence, ack and resolve buttons, live shift API (requirements 9.4, 9.6)
- [x] 27. Observability panel: pages sent, duplicates suppressed, retries, dead letters, time to explain, model cost per incident (requirement 9.5)
- [x] 28. SQLite persistence for shifts, incidents, pages, timeline and the spend ledger (requirement 10)
- [x] 29. Phone and laptop widths checked with headless Chrome screenshots in `docs/screenshots/` (requirement 9.7)

## Hardening before a public URL

- [x] 29a. Per client address rate limits on new shifts, simulations and actions, 429 with Retry-After, `TRUST_PROXY` hop count (requirements 7.4, 7.5)
- [x] 29b. Render free tier blueprint, Node pinned to 22, `HOST=0.0.0.0`, health check, docs/DEPLOY.md runbook

## Milestone 5 onward (owner gated)

- [ ] 30. Free tier host chosen and deployed by the owner, judge path documented
- [ ] 31. Demo video under 3 minutes, Kiro usage write-up, submissions


## Milestone 6: show the work (Kiro session, 2 Dec 2026)

- [x] 32. Storm feed in the shift snapshot: deliveries received and the last 40 verdicts (requirements 11.1, 11.2)
- [x] 33. Escalation ladder in the snapshot from `EscalationEngine.plan` (requirement 11.5)
- [x] 34. Property tests 15 and 16 (requirements 11.2, 11.5)
- [x] 35. UI: storm funnel and raw feed panel (requirement 11.3)
- [x] 36. UI: why it fired, from the shared thresholds (requirement 11.4)
- [x] 37. UI: escalation ladder with countdown (requirement 11.5)
- [x] 38. UI: belt clip pager, backlight, shake and vibrate with reduced motion respected (requirement 11.6)
- [x] 39. UI: demo night button (requirement 11.7)
- [x] 40. Screenshots, README and Kiro usage log updated