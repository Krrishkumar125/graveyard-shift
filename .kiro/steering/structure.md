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
src/server      Fastify app and entry point
src/cli         terminal replay
test/unit       one file per module
test/property   fast-check properties from design.md
test/integration  Redis backed tests, skipped without REDIS_URL
scripts         repo checks used by CI and hooks
```

- Core modules take a `Clock` or a `now` value. They never call `Date.now()` or `Math.random()`.
- New behaviour starts as a requirement in `.kiro/specs/graveyard-shift/requirements.md` and a task in `tasks.md`.
