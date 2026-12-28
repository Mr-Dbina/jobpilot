# JobPilot PH

A local web app that finds software and AI internships and junior roles in the Philippines, fills in the application forms and tracks them. Claude drives a visible Chromium window. Nothing is submitted until you approve it.

> **Status: portfolio demo.** Everything shown here runs on a made-up job site on your own computer. Live job portals are untested, and the app has no adapter for one. Runs are refused unless the local test portal is set.

![Review queue with a filled form, where each answer came from, and the Approve button](docs/screenshots/review-queue.png)

## What it does

1. You type a goal, such as "Prepare 3 junior developer applications".
2. The agent searches, opens jobs that fit and saves them. Missing facts, such as salary, stay empty.
3. In prepare mode, it fills in each form from your saved profile, answers and CV, then parks it for review.
4. You check the fields and the screenshot, then approve or skip.
5. The tracker keeps status, interview dates and notes.

| Live run                                                                 | Applications tracker                                                              |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| ![Run console with the live step feed](docs/screenshots/run-console.png) | ![Applications table with status and deadline](docs/screenshots/applications.png) |

A 90-second walkthrough script is in [docs/DEMO.md](docs/DEMO.md).

## Architecture

```mermaid
flowchart LR
  user([You]) --> web[React web app<br/>127.0.0.1]
  web -->|REST and event stream<br/>with a token| api[Fastify API<br/>127.0.0.1]
  api --> db[(SQLite)]
  api --> run[Run orchestrator]
  run -->|cleaned page text| claude[Claude Code CLI<br/>no tools]
  claude -->|one JSON action| run
  run --> browser[Visible Chromium]
  browser --> gate{Write gate}
  gate -->|reads| portal[Job site]
  gate -->|one approved request| portal
```

| Part    | Where             | Role                                                            |
| ------- | ----------------- | --------------------------------------------------------------- |
| Web app | `apps/web`        | React 19, Vite, Tailwind v4. Run console, review queue, tracker |
| API     | `apps/api`        | Fastify 5 on Node.js 24. Runs, reviews, browser and database    |
| Shared  | `packages/shared` | Zod schemas and types that both sides use                       |
| Storage | `data/`           | SQLite with Drizzle, CV and screenshots. Never in Git           |

Claude is a function here: page text in, one action out. It holds no browser, no tools and no secrets. The server checks each action against a fixed list, then does the work itself. The full design is in [docs/BLUEPRINT.md](docs/BLUEPRINT.md).

## Safety design

A job page is untrusted text, and one could tell the agent to press Submit. So the rules sit in code that Claude cannot reach.

| Rule                                                                                                           | Checked by                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| The portal gets no write before you approve, even when a page says "click submit"                              | [review.test.ts](apps/api/src/routes/review.test.ts), [runs.test.ts](apps/api/src/routes/runs.test.ts)                             |
| An approval lets one request through, once, from that tab to that address                                      | [submit-gate.test.ts](apps/api/src/browser/submit-gate.test.ts)                                                                    |
| If the form changed after your review, nothing is sent and you review it again                                 | [review.test.ts](apps/api/src/routes/review.test.ts)                                                                               |
| WebSocket, WebRTC, WebTransport, shared workers, `fetchLater` and FedCM cannot carry data out                  | [write-gate.test.ts](apps/api/src/browser/write-gate.test.ts), [side-channels.test.ts](apps/api/src/browser/side-channels.test.ts) |
| Claude runs with no tools, MCP servers or hooks. Every call is checked, and runs stop if that fails            | [claude-cli.test.ts](apps/api/src/browser/claude-cli.test.ts)                                                                      |
| Claude never sees the email, phone and answers you saved, only their names. The goal you type is sent as it is | [review.test.ts](apps/api/src/routes/review.test.ts), [sanitize.test.ts](apps/api/src/browser/sanitize.test.ts)                    |
| Every API route needs a token that is new at each start, and foreign `Host` and `Origin` values are refused    | [guard.test.ts](apps/api/src/guard.test.ts)                                                                                        |
| Other local pages cannot read your files through the web server or put the app in a frame                      | [web-server.test.ts](apps/api/src/web-server.test.ts)                                                                              |
| A CV must be a real PDF of at most 5 MB. The sixth upload in a minute gets a 429                               | [profile.test.ts](apps/api/src/routes/profile.test.ts)                                                                             |
| Run starts are limited to 60 a minute, and each run has job, step and repeat limits                            | [rate-limit.test.ts](apps/api/src/rate-limit.test.ts), [runs.test.ts](apps/api/src/routes/runs.test.ts)                            |

LinkedIn, Indeed and JobStreet are manual entry only. The API refuses to automate them.

### Known limits

- **Live portals are untested.** The only contact with one was a Kalibrr sign-in page, which showed a Cloudflare check.
- **Tabs of the same site can talk to each other.** A filled form cannot send anything itself, but its page could hand text to the agent's tab through a cookie or a message, and that tab may load it in a `GET`. This was reproduced, and it must be fixed before a live portal is added.
- **A page that floods the network while its tab closes can get a request out.** Normal send-on-close code is blocked. In a stress test with a request every millisecond, some closes let one or two through.
- **Not verified:** Chromium's own error reports (Reporting API and Network Error Logging), which need an HTTPS test site. Names that resolve to a private address are not checked either.
- **Sign-in with a pop-up** (Google, Facebook) works only while no form waits for review.
- **Tested on Windows 11 only.** The check for a browser profile in use does not work on macOS or Linux.
- **Not built yet:** profile and settings screens, CSV export, light theme, a full content security policy, encryption of `data/`.

## Demo

Needs the setup below, and the Claude Code CLI, signed in. Each step of a run is one Claude call on your account.

```bash
pnpm demo
```

1. Open http://127.0.0.1:5174.
2. Pick "Find 5 software internships", set Max openings to 5 and select **Start run**. A Chromium window opens, and the steps appear in the live feed.
3. Select **Prepare**, pick "Prepare 3 junior developer applications" and start again.
4. Open **Review**, check a form and select **Approve & submit**.
5. Open http://127.0.0.1:4100/_received to see all that the job site has received. It is empty before the first approval.

On 2026-12-28, from a fresh clone, the search run took 1:35 for 5 openings and the prepare run 1:39 for 3 forms. The job site had received nothing before the approval and one application after it.

The profile, CV, jobs and companies are made up. The demo has its own ports and keeps its data in `demo-data/`, so it never reads or changes your real data. To start again from empty, stop the demo and delete `demo-data/`.

## Setup

Needs Node.js 24 and pnpm 12.

```bash
git clone https://github.com/Mr-Dbina/jobpilot.git
cd jobpilot
pnpm install
cp .env.example .env
pnpm --filter @jobpilot/api exec playwright install chromium
pnpm db:migrate
pnpm dev
```

- Web: http://127.0.0.1:5173
- API: http://127.0.0.1:3001/health

## Commands

| Command            | Purpose                                                          |
| ------------------ | ---------------------------------------------------------------- |
| `pnpm dev`         | Run web and API with reload                                      |
| `pnpm demo`        | Run the web app, API and test portal on separate demo data       |
| `pnpm start`       | Run the API only                                                 |
| `pnpm build`       | Build the web app                                                |
| `pnpm typecheck`   | Check types                                                      |
| `pnpm lint`        | ESLint and Prettier check                                        |
| `pnpm format`      | Format files                                                     |
| `pnpm test`        | Run tests                                                        |
| `pnpm test-portal` | Start the local test job site on port 4100                       |
| `pnpm db:migrate`  | Create or update the database                                    |
| `pnpm db:rollback` | Undo the last migration, or the last N with `pnpm db:rollback N` |
| `pnpm db:backup`   | Save a copy of the database                                      |

## Tests

```bash
pnpm typecheck && pnpm lint && pnpm build && pnpm test
```

344 tests, about 2 minutes on a laptop with 8 GB of memory. They start real Chromium windows without a screen, a local test portal and a hostile test site. Claude is replaced by a script, so tests use no account. `pnpm audit --audit-level=high` found no known vulnerabilities on 2026-12-28.

## Reference

### API access

Every `/api/v1` call needs an `X-Local-Token` header. `GET /boot` returns the token, which changes each time the API starts. In dev, Vite forwards `/boot`, `/health` and `/api` to the API.

To upload a CV, send the PDF as the request body of `POST /api/v1/profile/cv`, with its URL-encoded name in `X-File-Name`. The limit is 5 MB, and 5 uploads a minute.

### Browser

`POST /api/v1/browser/launch` with `{"portal":"kalibrr"}` opens a visible Chromium window. Sign in there yourself. The session stays in `BROWSER_PROFILE_DIR`, and JobPilot never stores a password. Stop the API with Ctrl+C so Chromium can save the session. In dev, the API restarts when its code changes, which closes the browser.

### Prepare runs

A prepare run opens the form of each fitting job in its own tab and fills it in from your profile, your Q&A snippets and your CV. Claude only says which saved answer belongs in which field. It sees the names of your answers and the site name of each profile link, not the answers, and it cannot write text, click or submit in a form. Fields without a matching answer stay empty and are flagged.

A filled tab cannot send anything by itself (see [Known limits](#known-limits)). **Approve & submit** lets exactly one request through, from that tab to the address shown in the review. If the form changed after your review, nothing is sent and you review it again.

- **Focus browser** shows the tab, so you can fill in the flagged fields. The form's own submit button stays blocked. Approve in the review queue.
- **Fill again** appears when the form was lost because the browser or JobPilot closed.
- Some portals upload the CV as soon as it is chosen. JobPilot blocks that and flags the job. Apply there yourself.

Until the profile screen exists, set your profile with `PUT /api/v1/profile`, `/qa-snippets` and `/profile/cv`.

### Search runs

A run searches the test portal, asks Claude for one action at a time, and saves up to 20 openings with links. It needs the Claude Code CLI, signed in. It opens no form.

1. Run `pnpm test-portal` in its own terminal.
2. Set `TEST_PORTAL_ORIGIN=http://127.0.0.1:4100` in `.env` and start the API.
3. Send `POST /api/v1/runs` with `{"goal_prompt":"Find 5 software internships","mode":"search_only","portals":["kalibrr"]}`.
4. Follow the run in the web app, or `GET /api/v1/runs/:id/events`, a server-sent event stream. To get only missed steps after a drop, send the last id as `Last-Event-ID`.
5. Send `{"action":"pause"}`, `resume` or `stop` to `POST /api/v1/runs/:id/control`.

The test portal stands in for Kalibrr, so its openings are saved as `kalibrr` with `127.0.0.1` links. Use a separate `DATA_DIR` to keep them out of your own database.

When the portal shows a sign-in page or a human check, the run waits for you. `POST /api/v1/browser/launch` lets you use the browser, then `resume` continues. At all other times, the browser blocks every request that is not a `GET`, every WebSocket, and every redirect that leaves the portal. WebSockets are blocked while you use the browser too.

Each time it starts, the API makes one short Claude call to check that the CLI has no tools, MCP servers or hooks. `GET /api/v1/browser/status` shows the result, and runs are refused if it fails.

### Database

The database is `jobpilot.db` in `DATA_DIR`. Backups go to `backups/` in the same folder. Migrating or rolling back an existing database saves a `pre-migration-*.bak` first and keeps the last 5. `manual-*.bak` files from `pnpm db:backup` are never deleted.

Rolling back deletes the data in the tables it removes. To restore a backup, stop the app, delete `jobpilot.db-wal` and `jobpilot.db-shm`, then copy the backup over `jobpilot.db`.
