# JobPilot PH

Local web app that finds software and AI internships and junior roles, pre-fills applications and tracks them. It runs on `127.0.0.1` only, and nothing is submitted without your approval.

Status: Phase 1 (Foundation). The API has only `GET /health` and the web app is a placeholder. The full plan is in [docs/BLUEPRINT.md](docs/BLUEPRINT.md).

## Setup

Needs Node.js 24 and pnpm 12.

```bash
pnpm install
cp .env.example .env
pnpm dev
```

- Web: http://127.0.0.1:5173
- API: http://127.0.0.1:3001/health

## Commands

| Command          | Purpose                     |
| ---------------- | --------------------------- |
| `pnpm dev`       | Run web and API with reload |
| `pnpm start`     | Run the API only            |
| `pnpm build`     | Build the web app           |
| `pnpm typecheck` | Check types                 |
| `pnpm lint`      | ESLint and Prettier check   |
| `pnpm format`    | Format files                |
| `pnpm test`      | Run tests                   |
