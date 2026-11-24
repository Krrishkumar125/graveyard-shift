# How Kiro is used in Graveyard Shift

Working notes for the Kiroween write-up. Only record what actually happened in Kiro sessions; fill in the dated log as work goes on.

## What is in `/.kiro`

- `specs/graveyard-shift/requirements.md`: user stories with EARS style acceptance criteria, numbered so tasks and tests can point at them.
- `specs/graveyard-shift/design.md`: architecture, data model, error handling and seven correctness properties that map one to one onto the fast-check tests in `test/property/`.
- `specs/graveyard-shift/tasks.md`: the milestone task list, checked off as work lands.
- `steering/`: product rules (one problem, one page; rules set severity), stack, structure, TypeScript style, security and synthetic data, the model spend cap, git wording and the pager codebook.
- `hooks/`: tests on save, secret scan on save, a blocking pre tool hook that stops writes to `.env`, a wording check when the agent stops, and the eval run on detector or explainer changes.

## Session log

| Date | Surface | What was done | Outcome |
|---|---|---|---|
| | | | |

## Write-up checklist (from the official rules)

- Vibe coding versus specs: which parts came from the spec and which were conversational
- Steering: which steering file changed the output, with an example
- Hooks: which hooks ran and what they caught
- Property based testing: which requirements got properties and what they caught
- MCP and powers, if used
- IDE, CLI, Web or Crew, if more than one was tried
