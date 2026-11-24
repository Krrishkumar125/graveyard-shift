---
inclusion: always
---

# Product

Graveyard Shift watches synthetic logs and metrics, opens an incident when something breaks and pages the on-call person with a numeric code, like a 1996 pager. Later it explains what broke from the evidence only.

- The hook is the pager. Every page has a numeric code from `src/pager/codes.ts`. Keep the retro feel in UI copy and docs: beeps, cap codes, "911" for urgent.
- The promise is one problem, one page. Any change that could page twice for the same thing is a bug, even if a test does not catch it yet.
- Rules decide severity. A model may describe an incident but never sets or changes severity.
- When evidence is thin, say `unknown`. Never invent a cause.
- Built for two events: Kiroween 2026 (Resurrection) and Homingo Hack Days Edition 01 (Automation track).
