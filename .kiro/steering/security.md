---
inclusion: always
---

# Security and data

- Synthetic data only. No real logs, names, emails, phone numbers, addresses or health data, in code, fixtures, screenshots or the video.
- Responders are handles from `src/paging/oncall.ts`. Cap codes are 4 digit synthetic values.
- Never commit secrets. Keys live in the host's secret store or a local `.env`, which is gitignored. `.env.example` holds key names only.
- `npm run check:secrets` must stay clean. The scanner also flags personal mailbox addresses and phone numbers.
- Do not log request headers that may carry credentials. The Fastify logger redacts `authorization` and `cookie`.
- Every HTTP input is bounded: strict Zod objects, numeric ranges, a 16 KB body limit.
- Every state changing route has a per client address rate limit (`src/server/rate-limit.ts`, bounded memory). Behind a reverse proxy set `TRUST_PROXY` to the hop count, never to "trust everything".
