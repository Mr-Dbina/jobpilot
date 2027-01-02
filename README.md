# JobPilot PH

A local web app that finds software and AI internships and junior roles in the Philippines, helps you apply and tracks your applications. It has two modes:

| Mode                                  | Jobs                                                   | Who applies                                                                                     |
| ------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| **Real job discovery and tracker**    | Real ones, from public job feeds or pasted by you      | You, in your own browser. JobPilot drafts a cover note and answers to copy                      |
| **Local test-portal automation demo** | Made-up ones, on a job site that runs on your computer | The agent fills in the forms in a visible Chromium window. Nothing is sent until you approve it |

> **Status.** The form-filling agent is a portfolio demo. It is untested on live job portals and has no adapter for one, and its runs are refused unless the local test portal is set. On real sites, JobPilot never signs in, fills in a form or submits.

![Review queue with a filled form, where each answer came from, and the Approve button](docs/screenshots/review-queue.png)

## Real job discovery and tracker

Open **Real jobs** in the web app.

**From public job feeds.** Greenhouse, Lever and Ashby publish the openings of each company as open JSON feeds.

1. Add a company by its name on the job board, such as `gitlab` for `job-boards.greenhouse.io/gitlab`. The watchlist holds up to 30.
2. Select **Sync jobs**. JobPilot reads one feed a second, keeps one row per opening and removes closed ones.
3. Filter by level, topic, place and match score. Any chosen level and any chosen topic must match. Junior includes graduate, apprentice, trainee and early-career titles, unless the title also names a senior role. Software includes back-end, front-end, Python, web and mobile titles.
4. **Open listing** opens the real page in a new tab. **Save** puts the job in the tracker.

**From JobStreet, Kalibrr, LinkedIn and Indeed.** Paste the link, title, company, location and description under **Add real job**. JobPilot never opens the link.

**Fit and cover note.** For a saved job with a description, Claude lists the required skills, scores the fit, names mismatches and missing skills, and drafts a cover note and answers. Each has a copy button. This is one Claude call on your account, or two if the first answer is not valid. Check every claim before you use a text.

**Tracker.** Saved, Preparing, Applied, Interview, then Offer or Rejected, with notes and a follow-up date. **Export CSV** downloads the current filtered and sorted rows as RFC 4180 UTF-8, with spreadsheet formulas neutralised.

The match score in the list uses no Claude call: up to 60 points for the skills of your profile that the post names, 25 for an early-career title and 15 for the place. Both scores need [your profile](#prepare-runs).

After an update from an older version, run `pnpm db:migrate` first. It saves a backup.

## Local test-portal automation demo

1. You type a goal, such as "Prepare 3 junior developer applications".
2. The agent searches, opens jobs that fit and saves them. Missing facts, such as salary, stay empty.
3. In prepare mode, it fills in each form from your saved profile, answers and CV, then parks it for review.
4. You check the fields and the screenshot, then approve or skip.
5. The tracker keeps status, interview dates and notes.

| Live run                                                                 | Applications tracker                                                              |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| ![Run console with the live step feed](docs/screenshots/run-console.png) | ![Applications table with status and deadline](docs/screenshots/applications.png) |

A recorded walkthrough with voice-over is in [demo.mp4](demo.mp4). The 90-second script is in [docs/DEMO.md](docs/DEMO.md).

## Architecture

```mermaid
flowchart LR
  feeds[Greenhouse, Lever, Ashby<br/>public feeds] -->|read only| api
  user([You]) --> web[React web app<br/>127.0.0.1]
  web -->|REST and event stream<br/>with a token| api[Fastify API<br/>127.0.0.1]
  api --> db[(SQLite)]
  api --> run[Run orchestrator]
  run -->|cleaned page text| claude[Claude Code CLI<br/>no tools]
  claude -->|one JSON action| run
  run --> browser[Visible Chromium]
  browser --> gate{Write gate}
  gate -->|reads| portal[Job site]
  gate -->|form tabs| proxy[Own proxy<br/>for each form tab]
  proxy -->|reads, then one<br/>approved request| portal
```

| Part    | Where             | Role                                                                               |
| ------- | ----------------- | ---------------------------------------------------------------------------------- |
| Web app | `apps/web`        | React 19, Vite, Tailwind v4. Run console, review queue, tracker, profile, settings |
| API     | `apps/api`        | Fastify 5 on Node.js 24. Runs, reviews, browser and database                       |
| Shared  | `packages/shared` | Zod schemas and types that both sides use                                          |
| Storage | `data/`           | SQLite with Drizzle, CV and screenshots. Never in Git                              |

Claude is a function here: page text in, one action out. It holds no browser, no tools and no secrets. The server checks each action against a fixed list, then does the work itself. The full design is in [docs/BLUEPRINT.md](docs/BLUEPRINT.md).

## Safety design

A job page is untrusted text, and one could tell the agent to press Submit. So the rules sit in code that Claude cannot reach.

| Rule                                                                                                                                                                                                                                           | Checked by                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The portal gets no write before you approve, even when a page says "click submit"                                                                                                                                                              | [review.test.ts](apps/api/src/routes/review.test.ts), [runs.test.ts](apps/api/src/routes/runs.test.ts)                                                                  |
| An approval lets one request through, once, from that tab to that address                                                                                                                                                                      | [submit-gate.test.ts](apps/api/src/browser/submit-gate.test.ts)                                                                                                         |
| If the form changed after your review, nothing is sent and you review it again                                                                                                                                                                 | [review.test.ts](apps/api/src/routes/review.test.ts)                                                                                                                    |
| WebSocket, WebRTC, WebTransport, shared workers, `fetchLater` and FedCM cannot carry data out                                                                                                                                                  | [write-gate.test.ts](apps/api/src/browser/write-gate.test.ts), [side-channels.test.ts](apps/api/src/browser/side-channels.test.ts)                                      |
| Claude runs with no tools, MCP servers or hooks. Every call is checked, and runs stop if that fails                                                                                                                                            | [claude-cli.test.ts](apps/api/src/browser/claude-cli.test.ts)                                                                                                           |
| Claude never sees the email, phone and answers you saved, only their names. The goal you type is sent as it is. For a cover note, it gets your summary, skills, place, internship hours and CV text, with your name, email and phone taken out | [job-kit.test.ts](apps/api/src/routes/job-kit.test.ts), [review.test.ts](apps/api/src/routes/review.test.ts), [sanitize.test.ts](apps/api/src/browser/sanitize.test.ts) |
| JobPilot sends its own requests to three job feed hosts only, over HTTPS. Redirects and names that resolve to a private address are refused                                                                                                    | [fetch-json.test.ts](apps/api/src/services/fetch-json.test.ts)                                                                                                          |
| Job posts are untrusted text. They are shown as text, never as HTML, and only `http` and `https` links are kept                                                                                                                                | [web-jobs.test.ts](apps/api/src/web-jobs.test.ts), [job-feeds.test.ts](apps/api/src/services/job-feeds.test.ts)                                                         |
| Every API route needs a token that is new at each start, and foreign `Host` and `Origin` values are refused                                                                                                                                    | [guard.test.ts](apps/api/src/guard.test.ts)                                                                                                                             |
| Other local pages cannot read your files through the web server or put the app in a frame. The Vite dev server sends `default-src 'self'`, nonce scripts/styles, same-origin connections, blob images and `frame-ancestors 'none'`             | [web-server.test.ts](apps/api/src/web-server.test.ts)                                                                                                                   |
| A CV must be a real PDF of at most 5 MB. The sixth upload in a minute gets a 429                                                                                                                                                               | [profile.test.ts](apps/api/src/routes/profile.test.ts)                                                                                                                  |
| Run starts are limited to 60 a minute, and each run has job, step and repeat limits                                                                                                                                                            | [rate-limit.test.ts](apps/api/src/rate-limit.test.ts), [runs.test.ts](apps/api/src/routes/runs.test.ts)                                                                 |
| A form tab reaches the network only through its own local proxy. Plain HTTP requests need a pass from the write gate, and filling in the form cuts every open connection                                                                       | [form-proxy.test.ts](apps/api/src/browser/form-proxy.test.ts), [side-channels.test.ts](apps/api/src/browser/side-channels.test.ts)                                      |
| A form tab cannot pass cookies, storage or messages to another tab: each form runs in its own browser context                                                                                                                                  | [side-channels.test.ts](apps/api/src/browser/side-channels.test.ts)                                                                                                     |

LinkedIn, Indeed, JobStreet, Greenhouse, Lever and Ashby are never automated. The API refuses to open them in the agent's browser. Kalibrr is replaced by the test portal in every run.

### Known limits

- **Job feeds cover some companies only.** You must know which company uses which job board. Many employers in the Philippines use none of the three.
- **Places are read from the text.** A bare "Remote" often means one country, so it does not count as worldwide. Cities in the Philippines and large APAC cities are known by name, smaller ones are not. Read the listing.
- **Claude can be wrong, and a job post can try to steer it.** It has no tools, so the worst case is a bad text. Read it before you copy it.
- **Live portals are untested by the agent.** The only contact with one was a Kalibrr sign-in page, which showed a Cloudflare check.
- **Each form opens in its own browser window.** Sign-in cookies are copied when it opens, so a sign-in made afterwards does not reach an open form. Its own cookies and storage never reach other tabs.
- **Over HTTPS, a form tab that is not filled in yet can still get a write out when you close it yourself.** Chromium releases the requests it holds when a tab dies, before JobPilot hears of the close. Each form tab therefore has its own local proxy, which passes only what the write gate has let through. For plain HTTP that covers every request. HTTPS is encrypted, so there the proxy checks only the host, and an open connection can carry a write. Such a page has none of your saved answers yet, but it has the sign-in cookies. A filled tab has no open connection, except to the portal while an approved application is being sent (at most 35 seconds). A certificate authority per session could let the proxy read HTTPS, but it is not planned: JobPilot keeps normal TLS between the browser and the site. What protects you instead is that the tab is cut off before the first answer goes in, and that every submission and every `safeWrites` entry needs your approval.
- **The proxy covers form tabs only.** The agent's search tab and your sign-in tab do not use it, and closing them yourself during a flood is untested.
- **Tab closes are simulated.** The tests use Playwright's `page.close()`, not a real click on the X. With about one request a millisecond and three closes per case, all 12 flood cases let nothing out over plain HTTP.
- **Not verified:** Chromium's own error reports (Reporting API and Network Error Logging), which need an HTTPS test site. Names that resolve to a private address are not checked either.
- **Sign-in with a pop-up** (Google, Facebook) works only while no form waits for review.
- **Used on Windows 11 only.** The automated tests also run on Linux in CI. macOS is untested. On Linux, if another program reuses the process ID of a crashed Chromium, the browser profile looks locked. Close JobPilot and its browser, then delete `SingletonLock` from the `browser-profile` folder.
- **Not built yet:** encryption of `data/`; serving the built web app from `apps/api` (the CSP is set by the Vite dev server, and `pnpm start` runs the API only).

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

526 tests, about 3 minutes on a laptop with 8 GB of memory. On Windows 525 pass and one is skipped, which covers the Linux profile lock. On Linux all 526 pass. They start real Chromium windows without a screen, a local test portal and a hostile test site. Claude is replaced by a script, so tests use no account. `pnpm audit --audit-level=high` found no known vulnerabilities on 2027-01-01. GitHub Actions runs the same checks on pushes and pull requests to `main` (`.github/workflows/ci.yml`).

## Reference

### Real jobs API

| Route                        | Purpose                                                                  |
| ---------------------------- | ------------------------------------------------------------------------ |
| `GET`, `POST /watchlist`     | List the companies, or add `{"source":"lever","slug":"name"}`            |
| `DELETE /watchlist/:id`      | Remove a company and its found openings                                  |
| `POST /jobs/sync`            | Read every feed once. One at a time, 5 a minute                          |
| `GET /jobs`                  | `keywords`, `places` (comma-separated), `min_score`, `page`, `page_size` |
| `POST /applications`         | Save a job. `job_description` holds up to 20,000 characters              |
| `POST /applications/:id/kit` | Draft the fit, cover note and answers with Claude. 10 a minute           |

### API access

Every `/api/v1` call needs an `X-Local-Token` header. `GET /boot` returns the token, which changes each time the API starts. In dev, Vite forwards `/boot`, `/health` and `/api` to the API.

To upload a CV, send the PDF as the request body of `POST /api/v1/profile/cv`, with its URL-encoded name in `X-File-Name`. The limit is 5 MB, and 5 uploads a minute.

### Browser

`POST /api/v1/browser/launch` with `{"portal":"kalibrr"}` opens a visible Chromium window. Sign in there yourself. The session stays in `BROWSER_PROFILE_DIR`, and JobPilot never stores a password. Stop the API with Ctrl+C so Chromium can save the session. In dev, the API restarts when its code changes, which closes the browser.

The **Settings** page opens Chromium for Kalibrr, shows browser and Claude CLI health, and saves default run caps, delays, notifications and the light or dark theme. **Default max jobs** takes 1 to 25 and applies to prepare runs only, which use at most 20. Search only uses 20, unless you type another number for that run.

### Prepare runs

A prepare run opens the form of each fitting job in its own tab and fills it in from your profile, your Q&A snippets and your CV. Claude only says which saved answer belongs in which field. It sees the names of your answers and the site name of each profile link, not the answers, and it cannot write text, click or submit in a form. Fields without a matching answer stay empty and are flagged.

A filled tab cannot send anything by itself (see [Known limits](#known-limits)). **Approve & submit** lets exactly one request through, from that tab to the address shown in the review. If the form changed after your review, nothing is sent and you review it again.

- **Focus browser** shows the tab, so you can fill in the flagged fields. The form's own submit button stays blocked. Approve in the review queue.
- **Fill again** appears when the form was lost because the browser or JobPilot closed.
- Some portals upload the CV as soon as it is chosen. JobPilot blocks that and flags the job. Apply there yourself.

Set your profile, CV and Q&A answers on the **Profile** page. The same data is available through `PUT /api/v1/profile`, `/qa-snippets` and `/profile/cv`.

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

Rolling back deletes the data in the tables it removes. To restore a backup, stop the app, delete `jobpilot.db-wal` and `jobpilot.db-shm`, then copy the backup over `jobpilot.db`. Backup and restore were verified on 2027-01-01 in a throwaway `DATA_DIR`: the restored database kept a marker row and passed `integrity_check`.
