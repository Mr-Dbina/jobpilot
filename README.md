# JobPilot PH

Local web app that finds software and AI internships and junior roles, pre-fills applications and tracks them. It runs on `127.0.0.1` only, and nothing is submitted without your approval.

Status: Phase 3 (Local guard, profile and browser). The API has the token guard, profile, CV upload, Q&A snippets, settings and the Chromium launcher. The web app is still a placeholder. The full plan is in [docs/BLUEPRINT.md](docs/BLUEPRINT.md).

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
| `pnpm start`       | Run the API only                                                 |
| `pnpm build`       | Build the web app                                                |
| `pnpm typecheck`   | Check types                                                      |
| `pnpm lint`        | ESLint and Prettier check                                        |
| `pnpm format`      | Format files                                                     |
| `pnpm test`        | Run tests                                                        |
| `pnpm db:migrate`  | Create or update the database                                    |
| `pnpm db:rollback` | Undo the last migration, or the last N with `pnpm db:rollback N` |
| `pnpm db:backup`   | Save a copy of the database                                      |

## API access

Every `/api/v1` call needs an `X-Local-Token` header. `GET /boot` returns the token, which changes each time the API starts. In dev, Vite forwards `/boot`, `/health` and `/api` to the API.

To upload a CV, send the PDF as the request body of `POST /api/v1/profile/cv`, with its URL-encoded name in `X-File-Name`. The limit is 5 MB.

## Browser

`POST /api/v1/browser/launch` with `{"portal":"kalibrr"}` opens a visible Chromium window. Sign in there yourself. The session stays in `BROWSER_PROFILE_DIR`, and JobPilot never stores a password. Stop the API with Ctrl+C so Chromium can save the session. In dev, the API restarts when its code changes, which closes the browser.

## Database

The database is `jobpilot.db` in `DATA_DIR`. Backups go to `backups/` in the same folder. Migrating or rolling back an existing database saves a `pre-migration-*.bak` first and keeps the last 5. `manual-*.bak` files from `pnpm db:backup` are never deleted.

Rolling back deletes the data in the tables it removes. To restore a backup, stop the app, delete `jobpilot.db-wal` and `jobpilot.db-shm`, then copy the backup over `jobpilot.db`.
