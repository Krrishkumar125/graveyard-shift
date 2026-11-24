---
inclusion: always
---

# Spend cap for model calls

- Total model spend for the build window (21 Nov to 6 Dec 2026) is capped at USD 5.
- After that, USD 2 per calendar month until 30 Jan 2027, then the app is shut down or the cap is re-decided by the owner.
- The cap is enforced in code before every call: if the remaining budget cannot cover the worst case cost of the next call, refuse and return `unknown` with reason `budget`.
- A per day budget stops one bad day from eating the month.
- Tests use a fake meter. No test, hook or CI job may call a paid API.
- Raising the cap, adding a paid plan or setting provider limits is the owner's decision only.
