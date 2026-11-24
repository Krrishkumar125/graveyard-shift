---
inclusion: fileMatch
fileMatchPattern: "**/*.ts"
---

# TypeScript style

- Prefer plain functions and small classes with explicit state. No decorators, no dependency injection frameworks.
- Model states with unions (`'open' | 'acknowledged' | 'resolved'`), not booleans.
- Validate at the boundary with Zod, then trust the inferred types inside.
- Handle `undefined` from indexed access explicitly; do not silence it with `!`.
- Use `import type` for type only imports and `.js` extensions in relative imports.
- Tests assert behaviour a caller can see. Put shared builders in `test/helpers/fixtures.ts`.
- Comments explain why, not what.
