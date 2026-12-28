# JobPilot PH

Local web app that finds software and AI internships and junior roles, pre-fills applications and tracks them. It runs on `127.0.0.1` only, and nothing is submitted without your approval.

Status: Phase 6a (first demo). The web app has the run console and the applications tracker. Search runs work on a local test portal. Real portals, form pre-fill, the review queue, and the profile and settings screens are not built yet. The full plan is in [docs/BLUEPRINT.md](docs/BLUEPRINT.md).

## Demo

Needs the setup below and the Claude Code CLI, signed in. Each step of a run is one Claude call.

```bash
pnpm demo
```

1. Open http://127.0.0.1:5174.
2. Pick "Find 5 software internships", set Max openings to 5 and select **Start run**. A Chromium window opens and the steps appear in the live feed. It takes about 2 to 3 minutes.
3. Open **Applications**, select a job, set it to Interview with a date and save.

The command starts the web app, the API and a made-up job site. Every opening from that site is marked "Test portal (demo)". The demo has its own ports and keeps its database and browser profile in `demo-data/`, so it never reads or changes your real data. To start again from empty, stop the demo and delete `demo-data/`.

## Setup

Needs Node.js 24 and pnpm 12.

```bash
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

## API access

Every `/api/v1` call needs an `X-Local-Token` header. `GET /boot` returns the token, which changes each time the API starts. In dev, Vite forwards `/boot`, `/health` and `/api` to the API.

To upload a CV, send the PDF as the request body of `POST /api/v1/profile/cv`, with its URL-encoded name in `X-File-Name`. The limit is 5 MB.

## Browser

`POST /api/v1/browser/launch` with `{"portal":"kalibrr"}` opens a visible Chromium window. Sign in there yourself. The session stays in `BROWSER_PROFILE_DIR`, and JobPilot never stores a password. Stop the API with Ctrl+C so Chromium can save the session. In dev, the API restarts when its code changes, which closes the browser.

## Search runs

A run searches the test portal, asks Claude for one action at a time, and saves up to 20 openings with links. It needs the Claude Code CLI, signed in. It never fills in or submits a form.

1. Run `pnpm test-portal` in its own terminal.
2. Set `TEST_PORTAL_ORIGIN=http://127.0.0.1:4100` in `.env` and start the API.
3. Send `POST /api/v1/runs` with `{"goal_prompt":"Find 5 software internships","mode":"search_only","portals":["kalibrr"]}`.
4. Follow the run in the web app, or `GET /api/v1/runs/:id/events`, a server-sent event stream. To get only missed steps after a drop, send the last id as `Last-Event-ID`.
5. Send `{"action":"pause"}`, `resume` or `stop` to `POST /api/v1/runs/:id/control`.

The test portal stands in for Kalibrr, so its openings are saved as `kalibrr` with `127.0.0.1` links. Use a separate `DATA_DIR` to keep them out of your own database.

When the portal shows a sign-in page or a human check, the run waits for you. `POST /api/v1/browser/launch` lets you use the browser, then `resume` continues. At all other times during a run, the browser blocks every request that is not a `GET`.

Each time it starts, the API makes one short Claude call to check that the CLI has no tools, MCP servers or hooks. `GET /api/v1/browser/status` shows the result, and runs are refused if it fails.

## Database

The database is `jobpilot.db` in `DATA_DIR`. Backups go to `backups/` in the same folder. Migrating or rolling back an existing database saves a `pre-migration-*.bak` first and keeps the last 5. `manual-*.bak` files from `pnpm db:backup` are never deleted.

Rolling back deletes the data in the tables it removes. To restore a backup, stop the app, delete `jobpilot.db-wal` and `jobpilot.db-shm`, then copy the backup over `jobpilot.db`.
