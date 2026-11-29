---
inclusion: always
---

# Structure

```
src/domain      types and Zod schemas
src/generator   seeded synthetic scenarios
src/detectors   buckets, rules, severity, fingerprints
src/incidents   incident store (open, fold, ack, resolve)
src/paging      escalation, on-call, delivery queues, notifiers
src/pager       numeric codebook
src/sim         wires everything on a manual clock
src/evidence    accepted events by id, for explanations
src/explainer   schema, local and model explainers, citation check
src/spend       spend meter and caps
src/eval        scripted scenarios, scorer, report
src/persistence SQLite repository
src/server      Fastify app, live shift manager, entry point
web/            React and Vite UI (shares types with src)
src/cli         terminal replay
test/unit       one file per module
test/property   fast-check properties from design.md
test/integration  Redis backed tests, skipped without REDIS_URL
web/test        UI tests (jsdom) and client helpers
scripts         repo checks used by CI and hooks
```

- Core modules take a `Clock` or a `now` value. They never call `Date.now()` or `Math.random()`.
- New behaviour starts as a requirement in `.kiro/specs/graveyard-shift/requirements.md` and a task in `tasks.md`.
