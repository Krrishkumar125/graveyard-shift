---
inclusion: fileMatch
fileMatchPattern: "src/pager/**"
---

# Pager codebook rules

- Format: `SEV-KIND-SVC-NNNN-L`, digits and dashes only, at most 20 characters.
- Severity: 911 (P1), 811 (P2), 411 (P3). Kind: 503 error burst, 666 bad deploy, 808 latency spike, 909 queue backlog. Service: 01 checkout, 02 search, 03 ledger, 04 mailroom.
- Codes are part of the public demo. Changing an existing code is a breaking change: update the README table, `design.md` and the codebook tests together.
- New kinds or services get a new code; never reuse a retired one.
