---
inclusion: always
---

# Stack

- Node 22, TypeScript in strict mode with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, ESM only.
- Fastify 5 for HTTP, Zod 4 for every boundary (env, HTTP bodies, incoming events), pino for logs.
- BullMQ on Redis or Valkey for page delivery in production; `MemoryDeliveryQueue` with the same contract for the simulator and tests.
- Vitest and fast-check. Property tests live in `test/property/` and are named `*.property.test.ts`.
- Later milestones: React and Vite for `web/`, SQLite for the hosted demo.
- Free tools and free tiers only. Do not add a dependency that needs a paid account.

Commands: `npm run check` runs everything CI runs. `npm run replay -- --scenario bad_deploy --chaos` shows one night in the terminal.
