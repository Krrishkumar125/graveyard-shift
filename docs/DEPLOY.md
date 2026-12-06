# Deploying Graveyard Shift

The app is one Node process: the Fastify API, the live shifts in memory and the built web UI. It needs Node 22.13 or newer and nothing else. No database service, no Redis, no keys. Storage is a SQLite file on local disk.

The repo ships a [Render](https://render.com) Blueprint, `render.yaml`, for a free web service.

## What the free plan means here

| Free plan behaviour | Effect on Graveyard Shift |
|---|---|
| Spins down after 15 minutes with no traffic, wakes on the next request in about a minute | The first visit after a quiet spell shows Render's loading page, then the pager. Nothing to do. |
| Local disk is lost on every restart, redeploy or spin down | Past shifts in `/api/history` start empty again. Live shifts never survive a restart anyway. |
| 750 free instance hours per workspace per month | One service running all month uses at most 744, so it fits. Keep it the only free service in that workspace. |
| No card needed | None is added. |

## Deploy from the public repo

1. Make sure `main` is green in GitHub Actions.
2. In the Render dashboard choose **New**, then **Blueprint**, and give it the public repo URL. Render reads `render.yaml` and proposes one free web service called `graveyard-shift`.
3. Apply. The build runs `npm ci --include=dev && npm run build`, the start command is `npm start`, and Render waits for `GET /health` to answer before it sends traffic.
4. When the deploy is live, open `https://graveyard-shift-9p7n.onrender.com/health`. Expect:

   ```json
   { "status": "ok", "version": "0.5.0", "explainer": "local" }
   ```

5. Run the judge path below against the live URL.
6. The live URL is already in the README: https://graveyard-shift-9p7n.onrender.com

If a Blueprint is not wanted, a plain **Web Service** works too. Use the same build and start commands, health check path `/health`, and set the environment variables in the table below.

## Settings

All of these are already in `render.yaml`. None of them is secret.

| Variable | Value on Render | Why |
|---|---|---|
| `NODE_VERSION` | `22` | `node:sqlite` needs 22.13 or newer. `.nvmrc` says the same. |
| `HOST` | `0.0.0.0` | Render only routes to a server bound on all interfaces. |
| `PORT` | set by Render | The server reads it; the default on Render is 10000. |
| `TRUST_PROXY` | `1` | Render's proxy adds one `X-Forwarded-For` hop. Trusting exactly one hop makes the rate limits key on the real visitor, and a forged header cannot dodge them. |
| `DATABASE_PATH` | `/tmp/graveyard-shift.db` | The free disk is temporary either way. |
| `EXPLAINER` | `local` | Free and deterministic. No model, no key. |
| `RATE_LIMIT_NEW_SHIFTS` | default 10 | New shifts and simulations per visitor per 10 minutes. |
| `RATE_LIMIT_ACTIONS` | default 120 | Ack, resolve and fast forward per visitor per minute. |

Only if a model explainer is ever switched on: add `EXPLAINER=model` and every `MODEL_*` value in the Render dashboard as secret environment variables, never in `render.yaml` or the repo, and set a spending limit on the provider side as well. The app's own spend cap still applies.

## Judge path

Works the same locally (`npm ci && npm run build && npm start`, then `http://127.0.0.1:3000`) and on the live URL.

1. Open the URL. After a quiet spell the first load can take about a minute while the service wakes up.
2. Leave the scenario on **Bad deploy on ledger** and press **Start shift**. Press **+5 min** three times.
3. The pager beeps and shows `911*666*03*0001*1`: P1, bad deploy, ledger, incident 1, level 1. The legend under it decodes each part. The explanation names the deploy and lists the events it cites.
4. Press **ACK**. Escalation stops.
5. Start again with **Slow deploy feed** ticked. The deploy record arrives five minutes late, so the incident opens as an error burst, then turns into a bad deploy when the record lands. The timeline shows the change and nobody gets a second first page.
6. Tick **Messy network** and **Flaky carrier** and start an error burst. The observability panel counts duplicates dropped and delivery retries, and there is still one page per level.

Without a browser:

```bash
URL=https://graveyard-shift-9p7n.onrender.com
curl -s "$URL/health"
curl -s -X POST "$URL/api/simulations" -H 'content-type: application/json' \
  -d '{"scenario":"bad_deploy","seed":6,"chaos":{"duplicateRate":0.5},"replays":2}'
```

The answer is the whole night as JSON: one `bad_deploy` incident, one page per level, and the counters.

## Checking the rate limits after a deploy

```bash
for i in $(seq 1 11); do
  curl -s -o /dev/null -w "%{http_code} " -X POST "$URL/api/simulations" \
    -H 'content-type: application/json' -d '{"scenario":"baseline"}'
done; echo
```

Expect ten `200` and then `429`. Wait ten minutes, or use another network, before running the judge path again from the same address.

## Keeping it up until judging ends

Kiroween judging runs until 29 Jan 2027, 1:00 pm Pacific time (30 Jan 2027, 02:30 IST). Leave the service and the repo as they are until then: no paid changes, no renames, and keep auto deploy on `main` so a fix ships by itself. If the free hours ever run out in a month, Render suspends free services until the next month starts, so do not add a second free service to the same workspace.

## Rollback

Render keeps the two most recent previous deploys on the free plan. To roll back, open the service, choose **Events** or **Deploys**, and redeploy the earlier commit. Or revert the commit on `main` and let auto deploy pick it up.
