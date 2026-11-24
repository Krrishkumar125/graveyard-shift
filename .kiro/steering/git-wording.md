---
inclusion: always
---

# Git and public wording

- Commit messages and PR text are short, plain and specific: "Add escalation engine with ack stop", not marketing copy.
- No em dashes or en dashes anywhere in tracked text or commit messages. `npm run check:wording` enforces it.
- Commit subjects and PR titles describe the change, not the tools used to make it. Tools are listed in the README tool list and in `docs/kiro-usage.md`.
- `main` is the only long lived branch. One concern per PR.
- Never push, create the public repo or deploy without the owner's go ahead.
