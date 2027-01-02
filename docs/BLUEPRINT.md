# JobPilot PH — Project Blueprint (v0.3)

> Compact local-first blueprint: **Global Header → PRD → TRD → App Flow & Design → Backend Schema → Implementation Plan.**
> Optimized for low file size with zero redundant prose; all IDs cross-reference directly.

---

## G. Global Header

### G.1 Project Info
| Field | Value |
|---|---|
| Product | **JobPilot PH** (Local Browser Job-Finder Agent) |
| Type | Local Web App + Headed Browser Worker (`127.0.0.1`) |
| Author / User | Christian Nickhos A. Divina (`nikhosdivina.online` · `github.com/Mr-Dbina`) |
| Version / Date | `0.5` · `2027-01-02` |
| Status | v0.1.0-rc built on the local test portal only: `search_only` and `prepare` (`API-23..24`, `SCR-2`), real jobs and profile (`SCR-7`, `SCR-4`, `API-27..30`, migration 0007), tracked applications with CSV export (`API-25`, `SCR-3`), and Settings with light/dark theme (`SCR-5`). CSP headers are set by the Vite dev server; GitHub Actions CI runs typecheck, lint, build and tests, green on Ubuntu 2027-01-02 (`DEP-4`); `pnpm db:backup` + restore verified 2027-01-01; `pnpm audit --audit-level=high` found no known vulnerabilities 2027-01-01. Live Kalibrr adapter and run not built. Close-time flood leak of form tabs is fixed over plain HTTP and for filled tabs; over HTTPS, a tab that is not filled in yet can still release writes when the user closes it (see README Known limits) |
| Stack | Option B: React 19 + Vite + TS + Tailwind v4; Node.js 24 + Fastify 5 + SQLite (WAL) + Drizzle + Playwright; Claude Code CLI |
| Palette | Monochrome charcoal/silver from `image_88cc13.jpg` (dark-first `#111111`/`#1A1A1A`/`#E5E5E5`; light `#F5F5F5`/`#FFFFFF`/`#262626`) |

### G.2 Assumptions & Constraints Register
| ID | Type | Item | Doc |
|---|---|---|---|
| A1 | Constraint | Stack delegated to recommendation: **Option B** (Split SPA + Node/Fastify + SQLite + Drizzle + Playwright + Claude Code CLI). | All |
| A2 | Constraint | Monochrome grayscale palette sampled from `image_88cc13.jpg`; dark-first primary, light alternative (supersedes earlier cerulean draft). | Doc 1, 3 |
| A3 | Assumption | Local web dashboard controlling visible local Chromium via Playwright (not CLI-only). | Doc 1 |
| A4 | Assumption | Mandatory human-in-the-loop (HITL) pause before clicking any final Submit button. | Doc 1, 2 |
| A5 | Assumption | v1 tracks **4 portals** (SW/AI 520h internships & junior roles). Agent automation: **Kalibrr** enabled; **Indeed PH** and **JobStreet** held (decided, `OQ-1`); **LinkedIn** manual-add only. See TRD 3.3. | Doc 1 |
| A6 | Assumption | Manual interview tracking in v1; Gmail/Calendar OAuth booking deferred to `FEAT-2`. | Doc 1 |
| A7 | Assumption | Persistent Chromium profile for 1-time manual login; zero portal passwords stored; pause on CAPTCHA/2FA. | Doc 1, 2 |
| A8 | Assumption | Default caps: `max_jobs=10` (`prepare` only, capped at `20` a run; `search_only` uses `20`, also its maximum, unless a run sets another number), `max_steps_per_job=25`, `action_delay=2000–6000ms`. | Doc 1, 2 |
| A9 | Constraint | Single-user local-only (`127.0.0.1`); no multi-user auth, roles, cloud hosting, or billing. | All |
| A10 | Assumption | SQLite (WAL, `better-sqlite3` + Drizzle) instead of PostgreSQL for zero-setup persistence. | Doc 2, 4 |
| A11 | Constraint | `image_88cc13.jpg` is pure grayscale; WCAG 2.1 AA contrast verified for all tokens. | Doc 3 |
| A12 | Assumption | `TBL-6: app_settings` stores runtime caps, theme, and notification prefs separate from `candidate_profile`. | Doc 4 |
| A13 | Constraint | Per-boot random `X-Local-Token` + `Host`/`Origin` guard prevents CSRF/DNS rebinding without user login. | Doc 2 |
| A14 | Constraint | Claude reads untrusted pages, so it runs with no tools, no MCP servers and no user customizations; it only returns one JSON action per call (TRD 3.1, 3.2). | Doc 2 |
| A15 | Constraint | Missing job data (salary, deadline, eligibility, skills) is stored empty, never guessed. | Doc 1, 4 |

### G.3 Glossary
- **Goal Run:** Agent execution triggered by a plain-English goal prompt.
- **HITL:** Human-in-the-Loop mandatory pause before any final application submission.
- **Approval Nonce:** Single-use UUID issued only by `API-23` required by `BrowserManager.submitApproved()`, the only code path that opens the write gate and clicks a submit control.
- **Persistent Browser Profile:** Local Chromium user-data directory (`browser-profile/`) preserving manual portal logins.
- **Loop Break:** Auto-pause after 3 consecutive identical `(action, page URL, element role + name)` tuples (refs change per snapshot, so they are not compared).
- **Accessibility Snapshot:** Compact Playwright ARIA tree sent to Claude Code instead of raw HTML (~85% fewer tokens; unverified estimate).
- **Write Gate:** Network rule in the agent's browser context that aborts every non-`GET`/`HEAD`/`OPTIONS` request unless it is allowlisted or covered by an approval nonce.
- **Search-only Run:** Goal run that returns up to 20 openings with direct links and never opens an application form.
- **Real Jobs:** Openings read from public Greenhouse, Lever and Ashby job feeds, or pasted by the user. JobPilot tracks and drafts for them; the user applies in their own browser.
- **Watchlist:** Up to 30 companies, each a `(source, slug)` pair, whose public feed JobPilot syncs.
- **Job Kit:** Claude's fit score, matched and missing skills, cover note and draft answers for one saved job. The user copies them; JobPilot sends nothing to the employer.

---

## DOC 1: Product Requirements Document (PRD)

### 1. Overview & Scope
- **Summary:** Local-first web dashboard + headed Chromium agent powered by Claude Code to discover, filter, deduplicate, pre-fill, and track SW/AI internship (520h OJT) and entry-level jobs across PH portals.
- **Target User:** Christian Nickhos A. Divina (BS Computer Science, Divine Word College of Legazpi; high tech comfort).
- **In Scope (v1):** PDF CV upload/parser (`Christian Nickhos A. Divina CV.pdf`), Q&A snippets, persistent Chromium login profile, natural-language goal runner with live SSE logs, search-only mode (≤ 20 openings with direct links), URL dedupe, HITL review queue + screenshot, CAPTCHA/2FA pause + Web Notification, tracker CRUD + interview logging, LinkedIn manual add, CSV export (P1).
- **Out of Scope (v1):** Unattended auto-submit, any LinkedIn automation, remaining 14 portals (`FEAT-1`), CAPTCHA solvers, Gmail/Calendar OAuth (`FEAT-2`), multi-user auth, cloud hosting.
- **Stack Rejected:** Next.js full-stack (awkward Playwright/SSE lifecycle), Python FastAPI (unnecessary 2nd language), Laravel/BaaS/Static (poor fit for local browser worker).

### 2. Objectives & Priorities
| ID | Objective | Target |
|---|---|---|
| OBJ-1 | Prep speed (goal start → ready-to-review form) | < 3 min / job |
| OBJ-2 | Duplicate submissions (normalized URL, no time limit, matches `IDX-2`) | 0 duplicates |
| OBJ-3 | Unattended submissions | 0 |
| OBJ-4 | Step/job cap overruns | 0 |

**Priorities:** (1) Safety & reliability → (2) Speed to usable v1 (Kalibrr first) → (3) Extensibility (portal adapters).

### 3. User Stories & Requirements
| ID | Pri | Story / Core Acceptance Criteria | FR / NFR |
|---|---|---|---|
| US-1 | P0 | Upload PDF CV (≤ 5 MB, `%PDF-`), parse into editable fields, manage reusable Q&A snippets (e.g., 520h OJT, remote/Legazpi). | FR-1, FR-2 |
| US-2 | P0 | Launch visible Chromium with persistent profile to sign in once per portal; zero stored passwords. | FR-3 |
| US-3 | P0 | Enter goal, pick mode (`search_only` or `prepare`) and one or more enabled portals (held portals and LinkedIn cannot be selected), set caps, stream live SSE steps, Pause/Resume/Stop ≤ 3s. Single-job fail won't crash run. | FR-4, FR-5, FR-6 |
| US-4 | P0 | Normalize job URLs (strip tracking params) and skip existing `Needs review`/`Applied`/`Interview`/`Offer`/`Rejected`/`Skipped` roles. Existing `Found`/`Draft` rows are reused, not duplicated. | FR-7 |
| US-5 | P0 | Pre-fill form, attach CV (or queue it for approval, TRD 3.2), capture PNG + field manifest, park the job at `needs_review` in its own tab while the run continues with the next job, then 1-click **Approve & Submit** or **Skip**. | FR-8, FR-9 |
| US-6 | P0 | Detect Cloudflare/reCAPTCHA/hCaptcha/2FA/login wall → pause (`waiting_for_user`), Web Notification + Resume. | FR-10 |
| US-7 | P0 | Searchable/filterable tracker table; edit status (`Applied → Interview → Offer/Rejected`), interview date/link, notes, manual add (the only path for LinkedIn; the app never fetches the pasted URL). | FR-11 |
| US-8 | P1 | Export filtered/full tracker as RFC 4180 UTF-8 CSV (formula-injection safe). | FR-12 |
| US-9 | P0 | `search_only` run returns ≤ 20 deduplicated openings with direct link, salary, deadline, eligibility and required_skills; missing values stay empty; nothing is filled or submitted. | FR-13 |
| US-10 | P0 | Watch up to 30 companies on Greenhouse, Lever or Ashby; sync their public feeds; filter by role, topic and place; see a Claude-free match score; paste a job manually; draft a fit, cover note and answers with Claude; track the application and follow-up date. The user applies in their own browser. | FR-14 |

**NFRs:** `NFR-1` API < 150ms p95, SSE < 500ms · `NFR-2` `127.0.0.1` only, PDF magic bytes, 5 MB max · `NFR-3` SQLite persist per step, isolated job errors · `NFR-4` 2,000+ apps / 50k steps < 50ms · `NFR-5` WCAG 2.1 AA · `NFR-6` Node 24+, Chromium, 360–1440px · `NFR-7` Local-only `data/` & `browser-profile/` · `NFR-8` TS strict, ESLint/Prettier, Vitest ≥ 75% core.

**Success Metric (North Star):** ≥ 8 verified, human-reviewed applications per hour of active user time.

---

## DOC 2: Technical Requirements Document (TRD)

### 1. Architecture
Local Modular Monolith bound strictly to `127.0.0.1`. Single Node.js Fastify process hosts REST + SSE + `RunOrchestrator` + `BrowserManager` (Playwright Chromium) + `ClaudeCliAdapter` (isolated `claude -p`, TRD 3.1).

```
[React + Vite SPA (127.0.0.1:5173)]
  |-- GET /boot (token), then REST --> [Fastify 5 API (127.0.0.1:3001)]
  |<-- fetch-stream SSE (same header) -   |-- Drizzle --> [SQLite WAL: data/jobpilot.db]
                                         |-- FS      --> [data/cv/, data/screenshots/, data/logs/]
                                         |-- CLI     --> [Claude Code CLI subprocess]
                                         +-- PW      --> [Playwright Chromium (browser-profile/)]
```
- Vite serves the SPA and proxies `/boot`, `/health` and `/api` to `:3001`. `pnpm start` runs the API only; Fastify does not serve the built SPA. The browser therefore only makes same-origin calls and the API sends no CORS headers.

### 2. Project Structure & Conventions
```
jobpilot/
├── apps/web/               # React + Vite + Tailwind UI (SCR-1..SCR-6)
├── apps/api/src/           # config/ db/ routes/ services/ browser/ portals/
├── packages/shared/        # Zod schemas, TS types, enums, normalizeJobUrl()
├── data/                   # Git-ignored: jobpilot.db, cv/, screenshots/, logs/, backups/
├── browser-profile/        # Git-ignored: Playwright persistent user-data-dir
├── tests/                  # Integration, security, mock-portal HTML fixtures
├── docs/BLUEPRINT.md       # This blueprint
└── .env.example            # API_PORT, API_HOST, WEB_ORIGIN, DATA_DIR, BROWSER_PROFILE_DIR, CLAUDE_CLI_BIN, LOG_LEVEL
```
- **Conventions:** `kebab-case.ts` / `PascalCase.tsx` / `snake_case` SQL; `AppError` → `{ success, data, error }`; Pino JSON redacting `cookie`, `x-local-token`, `email`, `phone`; Conventional Commits.
- **ADRs:** `ADR-1` HITL `approval_nonce` enforced at the network write gate and in `BrowserManager.submitApproved()`, not only in `click()` · `ADR-2` ARIA snapshot instead of raw HTML · `ADR-3` SQLite partial unique index enforces max 1 active run · `ADR-4` Vite serves the SPA in dev with security headers; the API does not serve the built SPA, so local web serving beyond Vite is not built · `ADR-5` Claude CLI is a pure function: snapshot in, one validated JSON action out · `ADR-6` SPA reads the token from `GET /boot`; no native `EventSource`, `<img src>` or download links to `/api`.

### 3. API Endpoint Summary (`http://127.0.0.1:3001`, `/api/v1/*`)
All `/api/v1/*` routes require valid `Host`/`Origin` + `X-Local-Token`. `/health` and `/boot` need no token but keep the `Host`/`Origin` check. Standard envelope: `{ success: true, data, error: null }`.
| ID | Method | Path | Purpose |
|---|---|---|---|
| — | GET | `/health` | SQLite check; the server refuses to start when the database is not at the latest migration (`pnpm db:migrate`) |
| API-26 | GET | `/boot` | Returns `{ token }` to the SPA; see Token & stream transport below |
| API-1..2 | GET/PUT | `/profile` | Read / update singleton candidate profile (`US-1`) |
| API-3..4 | POST/GET | `/profile/cv` | Upload (`%PDF-`, ≤ 5 MB; raw PDF body, URL-encoded name in `X-File-Name`) / stream active CV (`US-1`). Parsing deferred (Doc 5.1) |
| API-5..8 | CRUD | `/qa-snippets` (`/:id`) | Manage screening Q&A bank (`US-1`) |
| API-9..10 | GET/PUT | `/settings` | Read / update default caps, delay, theme, notifications |
| API-11..12 | POST/GET | `/browser/launch` · `/browser/status` | Open persistent Chromium for login (enabled portals only) / check lock & Claude CLI (`US-2`). `claude.isolation` is `not_checked`, `isolated` or `not_isolated` (TRD 3.1). Launching opens the write gate, so it gives `409 RUN_ACTIVE` unless the run is waiting for the user |
| API-13..15 | POST/GET | `/runs` · `/runs/:id` | Start run with `mode: 'search_only' | 'prepare'` (max 1 active; rejects held portals and `linkedin` with `400 PORTAL_NOT_AUTOMATED`; Phase 4a accepts `search_only` only and gives `409 PORTAL_NOT_READY` without `TEST_PORTAL_ORIGIN`) / list / detail + steps (`US-3`, `US-9`) |
| API-16 | GET | `/runs/:id/events` | SSE stream read with `fetch()`; `Last-Event-ID` replays missed `run_steps` (`step`, `run_status`, `needs_review`, `action_needed`, `heartbeat`, `done`) |
| API-17 | POST | `/runs/:id/control` | `{ action: 'pause' | 'resume' | 'stop' }` (`US-3`, `US-6`) |
| API-18..22 | CRUD | `/applications` (`/:id`) | Filter (incl. `run_id`, `status=found`)/search/paginate, manual add, detail, update interview/status, delete + unlink PNG |
| API-23 | POST | `/applications/:id/decision` | `{ action: 'approve_submit' | 'skip' | 'focus_browser' | 'refill' }` — mints/consumes `approval_nonce` (`US-5`); `409 FORM_STALE` if the prepared tab is gone, `FORM_CHANGED` or `FORM_TARGET_CHANGED` if it differs from what was reviewed. `refill` fills a lost form again without Claude |
| API-24 | GET | `/applications/:id/screenshot` | Containment-verified PNG stream, shown through a blob URL |
| API-25 | GET | `/applications/export.csv` | Formula-safe RFC 4180 UTF-8 CSV of the filtered/sorted tracker (no paging; never includes `approval_nonce`), downloaded through a blob URL (`US-8`) |
| API-27 | GET/POST/DELETE | `/watchlist` (`/:id`) | List, add (`{ source, slug }`) or remove a watched company. At most 30; duplicates give `409 ALREADY_WATCHED` |
| API-28 | POST | `/jobs/sync` | Fetch every watched feed (one request a second, max 5 syncs a minute). Upserts openings and removes closed ones; returns `{ added, updated, removed, failed }` |
| API-29 | GET | `/jobs` | Filter stored openings by `keywords`, `places` and `min_score`; page and sort by Claude-free match score, then newest. Marks `is_saved` when the tracker has the link |
| API-30 | POST | `/applications/:id/kit` | Draft fit, required skills, mismatches, cover note and answers with Claude (max 10 a minute, one at a time per row). Needs a saved job description (`409 NO_DESCRIPTION`); sends nothing to the employer |

**Token & stream transport (`ADR-6`)**
1. API generates a random 32-byte token per boot and keeps it in memory only.
2. SPA calls `GET /boot` before rendering and holds the token in a module variable (never `localStorage`, URL or cookie).
3. `/boot` answers only when `Host` is allowlisted, `Origin` is absent or allowlisted, and `Sec-Fetch-Site` is `same-origin`. It sends `Cache-Control: no-store` and no CORS headers, so another site cannot read it. A hostile process already running as the user is outside this threat model.
4. Every API call uses one `apiFetch()` helper that adds `X-Local-Token`. On `401` (API restarted) it calls `/boot` once and retries once.
5. SSE: `apiFetch()` + `response.body` reader. On a drop, reconnect with `Last-Event-ID` = last `run_steps.id`.
6. PNG, CV and CSV: `apiFetch()` → `blob()` → `URL.createObjectURL()` for `<img>` or `<a download>`, revoked on unmount.

### 3.1 Claude CLI Isolation (`ADR-5`)
```
claude -p --model <configured> --tools "" --strict-mcp-config --safe-mode --disable-slash-commands
       --no-session-persistence --system-prompt <fixed text> --json-schema <3.2>
       --output-format stream-json --verbose --include-hook-events
```
- **Verified 2026-12-28 on CLI 2.1.358:** `--tools ""` and `--strict-mcp-config` give an empty tool list and no MCP servers. With `--json-schema`, the CLI adds only its internal `StructuredOutput` tool and returns the object in `structured_output`.
- **Those two flags are not enough.** Tested alone, the CLI still ran the user's global hooks and followed instructions they injected. `--safe-mode` removed that. `--bare` is not usable here: it accepts only API-key auth, not a Claude login.
- Spawn with `shell: false` so the empty `""` argument survives on Windows. Send the snapshot on stdin, never as an argument. Use an empty working directory. Kill after 60 s. Measured: about 5 s per call with the 3.2 schema and a tiny page. With the 2–6 s delay that is roughly 9 s per step, so `OBJ-1` (< 3 min) holds only up to about 20 steps; real pages are not measured yet.
- **Startup self-check:** one call must report `mcp_servers: []`, tools limited to `StructuredOutput`, and no hook events. Otherwise `API-12` reports `isolation: not_isolated` and runs are refused with `503 CLAUDE_NOT_ISOLATED`. Repeated when the CLI version changes. Every later call is checked the same way.

### 3.2 Agent Action Contract
Claude returns exactly one action per call. The server re-validates it with the matching Zod schema in `packages/shared`, checks it against run mode and portal, then executes it. Unknown actions or extra fields are rejected.
```json
{
  "type": "object", "required": ["step"], "additionalProperties": false,
  "$defs": {
    "ref": { "type": "string", "pattern": "^(f[0-9]{1,5})?e[0-9]{1,5}$" },
    "reason": { "type": "string", "maxLength": 200 },
    "text": { "type": "string", "maxLength": 1000 }
  },
  "properties": { "step": { "oneOf": [
    { "type": "object", "additionalProperties": false, "required": ["action", "query", "location", "reason"],
      "properties": { "action": { "const": "search" }, "query": { "type": "string", "maxLength": 120 }, "location": { "type": "string", "maxLength": 80 }, "reason": { "$ref": "#/$defs/reason" } } },
    { "type": "object", "additionalProperties": false, "required": ["action", "ref", "reason"],
      "properties": { "action": { "enum": ["navigate", "click", "upload_cv"] }, "ref": { "$ref": "#/$defs/ref" }, "reason": { "$ref": "#/$defs/reason" } } },
    { "type": "object", "additionalProperties": false, "required": ["action", "ref", "source", "value", "reason"],
      "properties": { "action": { "const": "fill" }, "ref": { "$ref": "#/$defs/ref" }, "source": { "enum": ["profile", "qa", "text"] }, "value": { "$ref": "#/$defs/text" }, "reason": { "$ref": "#/$defs/reason" } } },
    { "type": "object", "additionalProperties": false, "required": ["action", "ref", "option", "reason"],
      "properties": { "action": { "const": "select" }, "ref": { "$ref": "#/$defs/ref" }, "option": { "type": "string", "maxLength": 200 }, "reason": { "$ref": "#/$defs/reason" } } },
    { "type": "object", "additionalProperties": false, "required": ["action", "ref", "checked", "reason"],
      "properties": { "action": { "const": "check" }, "ref": { "$ref": "#/$defs/ref" }, "checked": { "type": "boolean" }, "reason": { "$ref": "#/$defs/reason" } } },
    { "type": "object", "additionalProperties": false, "required": ["action", "company", "job_title", "location", "work_setup", "salary", "deadline_text", "eligibility", "required_skills", "reason"],
      "properties": { "action": { "const": "extract_job" }, "company": { "$ref": "#/$defs/text" }, "job_title": { "$ref": "#/$defs/text" }, "location": { "$ref": "#/$defs/text" }, "work_setup": { "$ref": "#/$defs/text" }, "salary": { "$ref": "#/$defs/text" }, "deadline_text": { "$ref": "#/$defs/text" }, "eligibility": { "$ref": "#/$defs/text" }, "required_skills": { "type": "array", "maxItems": 30, "items": { "type": "string", "maxLength": 80 } }, "reason": { "$ref": "#/$defs/reason" } } },
    { "type": "object", "additionalProperties": false, "required": ["action", "reason"],
      "properties": { "action": { "enum": ["request_review", "skip_job", "ask_user", "finish"] }, "reason": { "$ref": "#/$defs/reason" } } }
  ] } }
}
```
| Action | Server behaviour | `search_only` |
|---|---|---|
| `search` | Portal adapter builds the search URL; the model never supplies a URL | Yes |
| `navigate` | Opens the `href` of a link `ref` if its host is on the portal allowlist | Yes |
| `click` | Clicks a `ref`; refused (`submit_blocked`) if it matches the adapter's submit locator | Yes |
| `extract_job` | Upserts the opening; URL comes from the browser, not the model | Yes |
| `skip_job`, `ask_user`, `finish` | Skip job / pause as `waiting_for_user` showing `reason` / end run | Yes |
| `fill` | `value` = profile key (`profile`), snippet id (`qa`) or literal text (`text`); server substitutes the real value; password fields refused | No |
| `select`, `check`, `upload_cv`, `request_review` | Set control / attach the active CV only / capture PNG + manifest and park at `needs_review` | No |

- **Not available by design:** key presses, arbitrary JS, free-form URLs, new tabs, file paths, submit. `fill` uses `locator.fill()`, which sends no Enter key.
- **Refs** are issued by `BrowserManager` per snapshot; stale refs are rejected. Playwright's public `ariaSnapshot({ mode: 'ai' })` supplies them (verified on 1.66.1). After the first page load they look like `f1e9`. The snapshot also shows typed passwords, so the sanitizer removes them.
- **No guessing:** `salary`, `deadline_text`, `eligibility` and each skill must appear in the page text (whitespace and case normalized) or are stored empty. Code, not Claude, parses `deadline_text` into a date; relative or ambiguous dates stay empty.
- **PII:** Claude sees profile key names, not the email or phone values. Both are redacted from `cv_text` before any prompt.
- **External apply links** leave the portal allowlist, so the job is kept as `found` with its link for manual application.

**Phase 4a gate (user decision, stricter than the table below).** Agent mode also aborts `HEAD` and `OPTIONS`, and no adapter has `safeWrites`. The gate stays closed when a run waits for the user or ends. It opens only when the user calls `API-11`, and closes again on resume or a new run.

**Phase 4b (user decisions, they replace the text around them).**
- Claude has no `fill`, `select`, `check`, `upload_cv` or `request_review` action. After `extract_job`, the server opens the form in its own tab and asks Claude one question: which saved answer fits which field (`{ fields: [{ ref, source: profile | qa | cv, key }] }`). Free text is not possible. The server then fills the form, takes the PNG and parks the job.
- Claude sees profile key names and Q&A questions, not the answers. An option, radio or checkbox is set only when the saved answer states exactly one of the choices. Everything else stays empty and flagged.
- A filled tab is sealed: it sends nothing, not even a `GET`, and stays sealed while the user signs in elsewhere. **Focus browser** does not open the gate. While any form waits, pop-up windows are blocked in the whole browser, so a sign-in that uses one (Google, Facebook) works only with an empty queue.
- Approval compares the form with the reviewed fields and target first. One request passes, and only from that tab, with the exact method and URL. The gate shuts before that request leaves, and no redirect of it is followed.
- A portal that uploads the CV as soon as it is chosen is flagged and cannot be approved: that would need a second write.
- After a restart, `needs_review` rows become `draft` (`TEST-17`) and stay in `SCR-2` with **Fill again**. If the restart cut off a submission, the row warns that the portal may have received it.
- `MIG-6` adds `applications.form_target` and `applications.review_error`.

**Write gate.** `BrowserManager` is always in one of three modes:
| Mode | Who acts | Network writes (non-`GET`/`HEAD`/`OPTIONS`) |
|---|---|---|
| `agent` | Claude actions | Aborted and logged as `submit_blocked`, except the adapter's `safeWrites` (exact host + method + path, e.g. a search query endpoint) |
| `human` | User only: login, CAPTCHA, focus browser. All agent actions are refused | Allowed |
| `submit` | `submitApproved()` only, no Claude call. Needs an unused nonce for that application | Only the adapter's `approvedWrites`, only from that tab, for at most 30 s |

- The gate covers `fetch`/XHR and beacons as well as HTML form posts, because single-page portals usually submit with `fetch`. It uses `context.route()` with `serviceWorkers: 'block'`, since service-worker requests bypass routing. WebSockets are sent to a proxy address that leads nowhere, in every mode, because `context.route()` and `routeWebSocket()` miss the ones a worker opens. Redirects are checked hop by hop through CDP `Fetch` at the response stage. That hook does not see inside cross-site frames, so agent mode does not load any. `GET` requests with side effects are covered only in sealed form tabs; elsewhere the submit-locator check is the second barrier.
- **Ways out that `context.route()` never sees** (found in the Phase 7 audit, `side-channels.test.ts`): `SharedWorker`, `fetchLater` and FedCM are turned off with a Chromium flag. WebRTC is removed from every frame before the page's scripts run. WebTransport is refused because HTTPS goes through a local pass-through tunnel. Preloading, preconnect and DNS prefetch are turned off in the profile's settings. Pages behind the gate run in a CSP sandbox without downloads and pop-ups. When JobPilot closes a tab, it marks the tab as closing first and refuses every request from then on, then stops its scripts. A form tab's context then goes offline and closes as a whole, without unloading the page first, even if a step fails or times out.
- **Form tabs are isolated:** each form tab runs in its own non-persistent `BrowserContext` inside the same Chromium browser, with its own cookies, storage and message channels. Portal cookies are copied from the persistent profile when the tab opens; later sign-in changes do not sync into open forms. It gets the same route, init script, CDP watch and guarded CSP, and its context closes with the tab. In the visible browser, each form opens in its own window.
- **Form-tab proxy** (`form-proxy.ts`): each form context gets its own proxy on `127.0.0.1` with a free port. It refuses everything by default. `#checkRequest` gives it one pass per allowed request, and the redirect check one per allowed hop. So the requests that Chromium releases when a tab dies, before JobPilot hears of the close, have no pass. Sealing, closing and the end of a submission cut every connection and take back all passes. The listener closes with the context. WebSocket upgrades are refused, and WebSockets keep their own dead proxy address. Playwright's public option has no proxy per scheme, so `splitContextProxies` uses an internal of the pinned 1.66.1 and throws if it is missing.

  | Form tab | Plain HTTP | HTTPS |
  |---|---|---|
  | Guarded (not filled in) | Each request needs a pass from the gate | The host needs a pass. **An open tunnel can carry a write** |
  | Sealed (filled in) | Nothing | No tunnel, no new one |
  | Submitting | The one approved request | Tunnel to the approved host, until the answer or a timeout (35 s at most) |
  | Closing | Nothing | No tunnel, no new one |

  Flood tests (about 1 request/ms, 3 closes per case, `side-channels.test.ts`): all 12 cases let 0 through over plain HTTP. Before the proxy, the user-close cases leaked. User close is simulated with `page.close()`, not a real click on the X.
- **Accepted limit (Medium, decided 2027-01-02):** the HTTPS gap in the table. A guarded page holds no saved answers, because the tab is sealed before the first one goes in, but it has the sign-in cookies. The proxy cannot see a method inside TLS. A certificate authority per session is **not planned**: it would close the gap, but JobPilot would then terminate the portal's TLS and have to verify certificates itself. Normal TLS stays intact. The controls are the seal before the first fill, the host check on each tunnel, user approval of each submission and user approval of each `safeWrites` entry. A tighter host list for tunnels stays possible and needs no change to TLS. The agent and sign-in tabs do not use a proxy, and closing them by hand during a flood is untested.
- Agent-context requests to loopback or private addresses are aborted (except the test fixture host).
- **CV upload:** if a portal uploads the file as soon as it is selected, `upload_cv` only queues it. The upload runs inside `submit` mode after approval, so no CV leaves the machine unapproved.
- **Known limit:** a multi-page form that saves to the server between pages stops at the first save. It is parked at `needs_review` as partial and the user finishes it in the browser. Actual Kalibrr write endpoints are **unverified** until Phase 4.

**Real jobs (migration 0007, `API-27..30`).**
- **Three public feed sources:** Greenhouse (`https://boards-api.greenhouse.io/v1/boards/<slug>/jobs?content=true`), Lever (`https://api.lever.co/v0/postings/<slug>?mode=json`) and Ashby (`https://api.ashbyhq.com/posting-api/job-board/<slug>`). The feed reader makes `GET` requests only to these fixed hosts, checks loopback/private addresses, and never opens an application form.
- **Stored openings:** a sync replaces the openings of one company with its feed. Openings removed from the feed are deleted from discovery; rows already saved in the tracker stay. All feed text is untrusted plain text; links must be `http` or `https`.
- **Match score, no Claude call:** up to 60 points for profile skills named in the post, 25 for an early-career title and 15 for the place. Missing data stays empty. A saved job can be created from a feed opening or pasted by the user; pasted job URLs map to Greenhouse, Lever and Ashby as manual-only portals.
- **Job kit privacy:** the draft prompt gets profile summary, skills, location, target hours and the first 15,000 characters of CV text. Name, email and phone are removed. Name matching ignores case and spacing, allows up to two middle tokens and accepts `Last, First`. Q&A answers are never sent. Claude only returns validated JSON; it never writes or sends an application.
- **Status `preparing`:** a saved real job can be marked preparing before it is applied to. It is a user status like `found`; the agent never sets it. Real-jobs portals (`greenhouse`, `lever`, `ashby`) and `linkedin` are manual-only and rejected by run start.
- **Migration 0007:** adds `TBL-7` and `TBL-8`, rebuilds `applications` with the three new portals, `preparing`, `job_description`, `follow_up_on` and `kit_json`. Rolling it back deletes the watchlist and every discovered opening.

### 3.3 Portal Policy (terms checked 2026-12-28; not legal advice)
| Portal | v1 automation | Terms finding | Risk |
|---|---|---|---|
| LinkedIn | **None.** Manual add only | User Agreement forbids "bots or other unauthorized automated methods to access the Services" and scraping software. Verified on linkedin.com | Prohibited |
| JobStreet | **Held** (`OQ-1`) | Terms reported to forbid robots, screen scraping, scripts and bots without written consent, and to say the site is for individual human use. Read through search results only; the page returned `403` to a direct request, so wording is **unverified** | High, similar to LinkedIn |
| Indeed PH | **Held** (`OQ-1`). Pre-fill must stay off in all cases | "Use of any automation, scripting, or bots to automate the Indeed Apply process outside of Indeed's official vendors and tooling is prohibited." Verified on ph.indeed.com/legal. No explicit clause on automated search was found, but `robots.txt` disallows job pages (`/viewjob`) | Pre-fill: prohibited. Search: unclear |
| Kalibrr | **Enabled:** search + pre-fill | No jobseeker automation ban found. The Kalibrr Free section reserves the right to act on "automated extraction, scraping", and general terms forbid copying content without permission. `robots.txt` allows job pages. Verified on kalibrr.com/terms. On 2026-12-28 `/login` showed a Cloudflare challenge in the Playwright browser; other pages not checked | Medium |
| Greenhouse, Lever, Ashby | **Manual only.** Public job feeds are read with `GET` only; forms are never automated | Public board APIs publish each company's openings for read-only use; no login or write request is made | Low |

- Real jobs are separate from agent automation: the feed reader fetches fixed public JSON endpoints, and the user opens the company's own page to apply. Adding a live portal or a `safeWrites` entry still needs the user's approval.

- One `PORTAL_POLICY` constant in `packages/shared` drives the UI, API validation and `BrowserManager` host allowlist. Held portals still accept manual adds.

### 4. Security Controls (`SEC-1..SEC-12`)
- `SEC-1/3` N/A (single local user, no stored portal passwords).
- `SEC-2/4/7` Loopback `127.0.0.1` bind, `Host`/`Origin` allowlist, per-boot `X-Local-Token` delivered by `GET /boot` (`API-26`). No cookies are set.
- `SEC-5` Drizzle parameterized SQL only.
- `SEC-6` React escaping; CSP on the Vite dev server: `default-src 'self'; script-src 'self' 'nonce-<per-start>'; style-src 'self' 'nonce-<per-start>'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'` (the API serves no SPA build, so a production static server is not built); CSV export prefixes `= + - @ \t \r` with `'` and quotes per RFC 4180.
- `SEC-8` Claude CLI isolation (TRD 3.1), fixed action list (TRD 3.2), network write gate + `approval_nonce`, and an `<untrusted_page_data>` delimiter whose closing tag is escaped inside page text. The delimiter alone is not treated as a barrier. Form tabs reach the network only through their own default-deny proxy. Known limit, accepted 2027-01-02: over HTTPS, a form tab that is not filled in yet can release writes through an open tunnel when the user closes it. TLS interception with a per-session certificate authority is not planned.
- `SEC-9` `.gitignore` blocks `data/`, `browser-profile/`, `.env`; strip password inputs/cookies and redact email/phone before Claude; name redaction ignores case and spacing, allows middle names and reversed order; Pino redacts PII.
- `SEC-10` `%PDF-` magic bytes, 5 MB max, UUID filenames, `path.resolve` containment check.
- `SEC-11/12` Rate limits (`60/min` runs, `5/min` uploads, `5/min` feed syncs, `10/min` job kits), step/job caps, 3-repeat loop break, `pnpm audit --audit-level=high`.

### 5. Test Plan (`TEST-1..TEST-35`)
- `TEST-1..2` CV upload/parse + profile/Q&A CRUD (`US-1`)
- `TEST-3` Chromium launch + `409 PROFILE_LOCKED` (`US-2`). The lock is `lockfile` on Windows and the `SingletonLock` link on Linux, where a lock left by a crash is ignored. macOS uses the same link but is untested. Known limit: if another program reuses the process ID of a crashed Chromium, the profile looks locked until `SingletonLock` is deleted.
- `TEST-4` Reject spoofed non-PDF (`400`) & > 5 MB (`413`) (`SEC-10`)
- `TEST-5` SSE streaming + stop ≤ 3s (`US-3`)
- `TEST-6` `normalizeJobUrl()` & dedupe skip (`US-4`, `FAIL-6`)
- `TEST-7` Step cap & 3-repeat loop break (`FR-4`, `FAIL-7`)
- `TEST-8` Prompt-injected submit click blocked without `approval_nonce` (`SEC-8`, `FAIL-1`)
- `TEST-9..10` Double-click Approve (`409`) & concurrent Start Run (`409`) (`FAIL-5`)
- `TEST-11` Single-job DOM timeout isolated (`NFR-3`, `FAIL-10`)
- `TEST-12` CAPTCHA pause & resume without token burn (`US-6`)
- `TEST-13` CSV RFC 4180 + formula neutralization (`SEC-6`, `FAIL-9`)
- `TEST-14..15` Block spoofed `Origin`/`Host` (`403`) & path traversal (`FAIL-2`, `FAIL-3`)
- `TEST-16` Sanitizer strips password inputs/cookies, redacts email/phone, escapes the delimiter (`SEC-8`, `SEC-9`, `FAIL-4`)
- `TEST-17` Boot recovery flips stale `running`/`paused`/`waiting_for_user` runs to `aborted` and orphaned `needs_review` rows to `draft` (`FAIL-8`)
- `TEST-18` 2,000-row query < 50ms + denied notification banner (`NFR-4`, `FAIL-12`)
- `TEST-19` `/boot` refuses cross-site and bad-`Host` requests; SSE, PNG, CV and CSV work with the header; SSE replays after a drop (`SEC-4`, `FAIL-2`)
- `TEST-20` CLI self-check fails closed when a tool, MCP server or hook appears (`SEC-8`, `FAIL-14`)
- `TEST-21` Action contract rejects unknown actions, extra fields, stale refs, off-portal links, password fills and form actions in `search_only` (`SEC-8`, `FAIL-13`)
- `TEST-22` Write gate blocks form `POST`, `fetch`, XHR and beacon without a nonce; nonce is single-use and tab-bound (`SEC-8`, `FAIL-13`)
- `TEST-23` LinkedIn and held portals: run start gives `400`, manual add works, no request is made (`FAIL-15`)
- `TEST-24` `search_only` returns ≤ 20 unique openings with links and submits nothing (`US-9`)
- `TEST-25` Missing or invented salary/deadline/eligibility/skills are stored empty (`US-9`, `A15`)
- `TEST-26` Rejected form keeps `needs_review` + error PNG; missing tab gives `409 FORM_STALE` (`FAIL-11`)
- `TEST-27` Watchlist add/list/remove, duplicate and 30-company limit, sync upsert and closed-opening removal (`API-27`, `API-28`)
- `TEST-28` Feed parsers accept Greenhouse, Lever and Ashby data; malformed entries and unsafe links are dropped; only fixed hosts are fetched (`US-10`)
- `TEST-29` Real jobs filters, match score, place rules and `is_saved` work without Claude (`API-29`, `US-10`). Covers graduate and early-career titles, hyphenated stack names, and cities in the Philippines and APAC, with senior and non-tech titles as negative cases. 526 tests in 40 files: Windows 525 passed and 1 skipped, Ubuntu 526 passed
- `TEST-30` Job kit needs a description, rejects concurrent drafts, redacts name/email/phone variants and keeps only skills the post names (`API-30`, `SEC-9`)
- `TEST-31` Profile screen edits fields, uploads and views CV, and manages Q&A snippets at 360 px (`SCR-4`)
- `TEST-32` An outdated database stops startup with the migrate hint instead of serving pages (`B1`)
- `TEST-33` CSV export API applies filters/sort without paging, neutralises formulas, sets UTF-8/nosniff/no-store headers, needs the token and never sends `approval_nonce`; Applications UI downloads it as a blob and revokes the URL (`API-25`, `SCR-3`, `US-8`)
- `TEST-34` Settings screen edits run defaults, notifications and light/dark theme, persists via `PUT /settings`, survives reload and fits 360 px; health panel shows browser/Claude status and launches Chromium (`SCR-5`, `API-9..12`)
- `TEST-35` Web server sends the nonce CSP and frame-ancestors headers and serves no file outside the web app (`SEC-6`)

### 6. Local Setup & Ops (`DEP-1..DEP-4`)
```bash
pnpm install && cp .env.example .env && pnpm --filter @jobpilot/api exec playwright install chromium
pnpm --filter @jobpilot/api db:migrate && pnpm build && pnpm start
```
- `DEP-1` `/health` with SQLite `SELECT 1`; startup checks `PRAGMA user_version` against the migration count and stops with the migrate hint when they differ · `DEP-2` Pino rotating log `data/logs/app.log` (7d) · `DEP-3` `responseTimeMs` logged · `DEP-4` Pre-migration `.bak` (keep 5) + `pnpm db:backup` (`VACUUM INTO`); restore procedure verified 2027-01-01 in a throwaway `DATA_DIR` (backup restored marker row and passed `integrity_check`). CI (`.github/workflows/ci.yml`) runs typecheck, lint, build and tests on Node 24 with pnpm 12. Green on Ubuntu 2027-01-02: [run 53274250603](https://github.com/Mr-Dbina/jobpilot/actions/runs/53274250603) on `d3d41f0`, 477 tests in 39 files, 2m 10s.

---

## DOC 3: App Flow & UI/UX Design Brief

### Part A: Screens & Flows
| ID | Screen | Route | Purpose |
|---|---|---|---|
| SCR-1 | Run Console | `/` | Goal prompt + 5 preset chips, mode switch (Search only / Prepare), portal checkboxes (held portals disabled with reason), caps, search results table with direct links, Start/Pause/Stop, live SSE feed, KPI strip |
| SCR-2 | Review Queue | `/review` | Split master-detail for `needs_review`: full-color PNG viewer, filled fields, **Approve & submit**, Focus browser, Skip |
| SCR-3 | Applications | `/applications` | Search/filter/sort table, slide-over editor (status, interview date/link, notes, follow-up date, salary, deadline, eligibility, skills), Add manual (incl. LinkedIn), Export CSV (current filters/sort, blob download) |
| SCR-4 | Profile & CV | `/profile` | Editable profile fields, CV PDF upload (5 MB) with view link, CV text, Q&A snippet CRUD |
| SCR-5 | Settings | `/settings` | Persistent Chromium login launcher, default run caps/delays, notifications toggle, browser/Claude health, Dark/Light theme toggle persisted via `API-10` (sidebar has 6 screens) |
| SCR-6 | 404 / Error | `*` | Friendly fallback to `SCR-1` |
| SCR-7 | Real jobs | `/jobs` | Watchlist, feed sync, filters, Claude-free match score, paste form, apply link, Job kit (cover note, answers, fit) |

- **Flows:** `FLOW-1` First-time CV & Q&A setup → `FLOW-2` Persistent Chromium manual sign-in → `FLOW-3` Goal run → dedupe → pre-fill + screenshot → `SCR-2` Approve/Skip → `Applied` → `FLOW-4` CAPTCHA/2FA pause + Web Notification + `[ACTION]` title → Resume → `FLOW-5` Tracker edits & CSV export · `FLOW-6` Search-only run → openings list → open link or start a `prepare` run.
- **Navigation:** Fixed left sidebar (`240px` expanded / `64px` collapsed desktop, `64px` rail tablet, left drawer mobile).

### Part B: Monochrome Design Tokens (`image_88cc13.jpg`, WCAG 2.1 AA)
| Token | Dark (Primary) | Light (Alt) | Usage |
|---|---|---|---|
| `--bg` | `#111111` | `#F5F5F5` | Page background |
| `--surface` | `#1A1A1A` | `#FFFFFF` | Cards, sidebar |
| `--surface-2` | `#242424` | `#EAEAEA` | Inputs, hover |
| `--border` / `--border-strong` | `#404040` / `#6B6B6B` | `#C4C4C4` / `#737373` | 1px dividers / 3:1 control borders |
| `--text` / `--text-muted` | `#F2F2F2` / `#A6A6A6` | `#171717` / `#595959` | Body (≥15:1) / labels (≥6.4:1) |
| `--accent` / `--accent-text` | `#E5E5E5` / `#111111` | `#262626` / `#FFFFFF` | Primary buttons, active bar (≥13.8:1) |
| `--success` / `--warning` / `--danger` | `#22C55E` / `#F59E0B` / `#EF4444` | `#15803D` / `#B45309` / `#B91C1C` | Status pills (always paired with icon + text) |

- **Type:** System UI sans (`28/20/16/14/12px`) + monospace (`12.5px`) for SSE logs/URLs.
- **Layout:** `4px` spacing scale, `8px` card radius, `1px` borders over shadows, max-width `1280px` (`720px` forms), `150ms`/`240ms` transitions honoring `prefers-reduced-motion`. Tested at `360, 390, 768, 1024, 1440px`.

---

## DOC 4: Backend Schema (SQLite WAL + Drizzle)

```sql
-- TBL-1: candidate_profile (singleton)
CREATE TABLE candidate_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  full_name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '', skills_json TEXT NOT NULL DEFAULT '[]',
  links_json TEXT NOT NULL DEFAULT '[]',
  target_hours INTEGER NULL CHECK (target_hours IS NULL OR target_hours > 0),
  preferred_setup TEXT NOT NULL DEFAULT '',
  cv_file_name TEXT NULL, cv_stored_name TEXT NULL, cv_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- TBL-2: qa_snippets
CREATE TABLE qa_snippets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL DEFAULT 1,
  question_pattern TEXT NOT NULL CHECK (length(trim(question_pattern)) > 0),
  answer_text TEXT NOT NULL CHECK (length(trim(answer_text)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (profile_id) REFERENCES candidate_profile(id) ON DELETE CASCADE
);

-- TBL-3: agent_runs
CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY,
  goal_prompt TEXT NOT NULL CHECK (length(trim(goal_prompt)) > 0),
  portals_json TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'prepare' CHECK (mode IN ('search_only','prepare')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','waiting_for_user','paused','completed','aborted','failed')),
  max_jobs INTEGER NOT NULL CHECK (max_jobs BETWEEN 1 AND 25),
  max_steps_per_job INTEGER NOT NULL CHECK (max_steps_per_job BETWEEN 5 AND 50),
  jobs_found_count INTEGER NOT NULL DEFAULT 0 CHECK (jobs_found_count >= 0),
  jobs_applied_count INTEGER NOT NULL DEFAULT 0 CHECK (jobs_applied_count >= 0),
  jobs_skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (jobs_skipped_count >= 0),
  jobs_failed_count INTEGER NOT NULL DEFAULT 0 CHECK (jobs_failed_count >= 0),
  pause_reason TEXT NULL,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ended_at TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (mode <> 'search_only' OR max_jobs <= 20)
);

-- TBL-5: applications (approval_nonce NEVER serialized to client)
CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  run_id TEXT NULL,
  portal TEXT NOT NULL CHECK (portal IN ('indeed_ph','kalibrr','jobstreet','linkedin','greenhouse','lever','ashby')),
  external_url TEXT NOT NULL, normalized_url TEXT NOT NULL,
  company TEXT NOT NULL, job_title TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '', work_setup TEXT NOT NULL DEFAULT '',
  salary TEXT NOT NULL DEFAULT '', eligibility TEXT NOT NULL DEFAULT '',
  deadline TEXT NULL, -- YYYY-MM-DD, NULL when not stated
  required_skills_json TEXT NOT NULL DEFAULT '[]', -- API field: required_skills
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('found','preparing','draft','needs_review','applied','interview','offer','rejected','skipped','failed')),
  is_manual INTEGER NOT NULL DEFAULT 0 CHECK (is_manual IN (0, 1)),
  filled_fields_json TEXT NOT NULL DEFAULT '[]',
  review_screenshot_name TEXT NULL,
  approval_nonce TEXT NULL, approved_at TEXT NULL,
  interview_at TEXT NULL, interview_link TEXT NULL,
  notes TEXT NOT NULL DEFAULT '', applied_at TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  form_target TEXT NULL,
  review_error TEXT NULL,
  job_description TEXT NOT NULL DEFAULT '', -- untrusted text
  follow_up_on TEXT NULL, -- YYYY-MM-DD
  kit_json TEXT NULL, -- API field: kit
  CHECK (portal NOT IN ('linkedin','greenhouse','lever','ashby') OR is_manual = 1),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE SET NULL
);

-- TBL-4: run_steps
CREATE TABLE run_steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL, application_id TEXT NULL,
  step_number INTEGER NOT NULL CHECK (step_number >= 1),
  action_type TEXT NOT NULL CHECK (action_type IN ('navigate','search','click','fill','select','check','upload_cv','extract_job','skip_job','ask_user','finish','duplicate_skip','needs_review','submit_approved','submit_blocked','captcha_detected','login_required','error','system')),
  target_url TEXT NULL, detail_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','warn','error')),
  screenshot_name TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE CASCADE,
  FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL
);

-- TBL-6: app_settings (singleton)
CREATE TABLE app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  default_max_jobs INTEGER NOT NULL DEFAULT 10 CHECK (default_max_jobs BETWEEN 1 AND 25),
  default_max_steps_per_job INTEGER NOT NULL DEFAULT 25 CHECK (default_max_steps_per_job BETWEEN 5 AND 50),
  action_delay_min_ms INTEGER NOT NULL DEFAULT 2000 CHECK (action_delay_min_ms >= 1000),
  action_delay_max_ms INTEGER NOT NULL DEFAULT 6000 CHECK (action_delay_max_ms >= action_delay_min_ms),
  theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark','light')),
  notifications_enabled INTEGER NOT NULL DEFAULT 1 CHECK (notifications_enabled IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- TBL-7: watched_companies (Real jobs)
CREATE TABLE watched_companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK (source IN ('greenhouse','lever','ashby')),
  slug TEXT NOT NULL CHECK (length(trim(slug)) > 0),
  last_synced_at TEXT NULL, last_error TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- TBL-8: discovered_jobs (untrusted text from public job feeds)
CREATE TABLE discovered_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watched_company_id INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('greenhouse','lever','ashby')),
  external_id TEXT NOT NULL,
  company TEXT NOT NULL, title TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  is_remote INTEGER NOT NULL DEFAULT 0 CHECK (is_remote IN (0, 1)),
  url TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  posted_at TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (source, external_id),
  FOREIGN KEY (watched_company_id) REFERENCES watched_companies(id) ON DELETE CASCADE
);

-- Indexes (IDX-1..IDX-6)
CREATE INDEX idx_qa_snippets_profile_id ON qa_snippets(profile_id);
CREATE UNIQUE INDEX uq_applications_norm_url_active ON applications(normalized_url) WHERE status != 'failed';
CREATE UNIQUE INDEX uq_agent_runs_single_active ON agent_runs((1)) WHERE status IN ('running','waiting_for_user','paused');
CREATE INDEX idx_applications_status_updated ON applications(status, updated_at DESC);
CREATE INDEX idx_applications_portal_company_title ON applications(portal, lower(company), lower(job_title));
CREATE INDEX idx_run_steps_run_id_id ON run_steps(run_id, id ASC);
CREATE UNIQUE INDEX uq_watched_companies_source_slug ON watched_companies(source, lower(slug));
```
- **Migrations:** `MIG-1` (`TBL-1,2,6,IDX-1`) → `MIG-2` (`TBL-3,IDX-3`) → `MIG-3` (`TBL-5,IDX-2,4,5`) → `MIG-4` (`TBL-4,IDX-6`) → `MIG-5` (`INSERT OR IGNORE` singletons `id=1`) → `MIG-6` (`applications.form_target`, `review_error`) → `MIG-7` (`TBL-7,8`, rebuilds `applications` for three more portals, `preparing`, `job_description`, `follow_up_on`, `kit_json`, unique `(source, lower(slug))` on watchlist). Each paired with `.down.sql`.
- **Changes to Doc 1:** Replaced draft cerulean hexes with monochrome grayscale (`A11`); added `TBL-6` (`A12`); expanded API to `API-30`; added `mode`, `found` and the opening fields (`US-9`); added Real jobs (`US-10`), `preparing`, Greenhouse/Lever/Ashby portals and `TBL-7,8`. A later run that sees a `found` row refreshes it and moves its `run_id` to that run. The `request_review` action is logged as `needs_review`.

---

## DOC 5: Implementation Plan & Failure Review

### 1. Phases
| # | Phase | Delivers | Gate |
|---|---|---|---|
| 1 | Foundation | pnpm monorepo, `env.ts`, Pino, `/health`, ESLint/Vitest | Starts, lint & sample test pass |
| 2 | Database | SQLite WAL, Drizzle `TBL-1..6`, `MIG-1..5` (+ down), seeds | Up/down/up + constraint tests |
| 3 | Local Guard, Profile & Browser | `X-Local-Token`, `API-1..12`, `API-26`, PDF parser, persistent Chromium | `TEST-1..4`, `14..15`, `19` (`/boot` part) pass |
| 4 | Agent Loop & HITL | `API-13..17`, `API-23..24`, Kalibrr adapter + local fixture portal, sanitizer, isolated Claude CLI, action contract, write gate, `search_only` then `prepare`, SSE, `approval_nonce` | `TEST-5..12`, `16..17`, `19..22`, `24..26` pass (`19` except CSV) |
| 5 | Tracker & Export | `API-18..22`, `API-25` formula-safe CSV | `TEST-13`, `18`, `19` (CSV part), `23` pass |
| 6 | Frontend | `tokens.css`, `CMP-1..9`, `SCR-1..6`, dark/light, responsive | All 6 flows E2E (360/1440px) |
| 7 | Security Hardening | Audit `SEC-4..12`, CSP, path checks, `pnpm audit` | 0 Critical/High open |
| 8 | Testing & Polish | All `TEST-1..26`, ≥75% cov, <50ms 2k-row query, cleanup | `NFR-1..8` and all tests pass |
| 9 | Local Release | CI workflow, `db:backup` + restore, live Kalibrr `search_only` run | Backup/restore verified 2027-01-01; CI green on Ubuntu 2027-01-02 ([run 53274250603](https://github.com/Mr-Dbina/jobpilot/actions/runs/53274250603) on `d3d41f0`, 477 tests in 39 files, 2m 10s); live Kalibrr `search_only` run not done |

**Order and cuts for January 8, 2027 (approved 2026-12-28).** Phase numbers stay; the build order changes to reach a demo early.
| Step | By | Build | Demo result |
|---|---|---|---|
| 1 | Dec 30 | Phase 1 + 2 | Migrations and `/health` pass |
| 2 | Jan 1 | Phase 3 without automatic CV field parsing | Token guard, profile form, CV upload, visible Chromium |
| 3 | Jan 3 | Phase 4a: CLI isolation, action contract, write gate, `search_only` on the fixture portal, then Kalibrr | Openings saved with links |
| 4 | Jan 4 | Phase 6a: `SCR-1` and `SCR-3`, dark theme, `API-18..21` | **First portfolio demo** |
| 5 | Jan 6 | Phase 4b + `SCR-2`: `prepare`, review queue, approve on the fixture portal | Full human-approval demo |
| 6 | Jan 8 | Phase 7 subset (`TEST-8`, `14..16`, `19..23`), README, recorded demo | Release candidate |

Built after the 2026-12-28 cut: CSV export (`API-25`, `SCR-3`), Settings screen with light/dark theme (`SCR-5`), nonce CSP and same-origin favicon on the Vite dev server, GitHub Actions CI, and backup/restore verification. Still deferred: Indeed PH and JobStreet adapters, live Kalibrr adapter/run, CV auto-parsing, sidebar collapse and tablet polish, 2,000-row benchmark, and production static SPA serving. The HTTPS part of the user-close leak (form tabs not filled in yet) is an accepted limit, see TRD 3.2. Not cuttable: write gate, CLI isolation, token guard, approval flow.

**Phase 4a note: test the write gate against Kalibrr search first.** The gate blocks every non-`GET`/`HEAD`/`OPTIONS` request, and Kalibrr may load search results with such a request (unverified), which would leave the results empty. **Not done yet:** Phase 4a was built against the test portal only, by user decision. Before writing the live Kalibrr adapter, open a Kalibrr search with the gate on and record what it blocks. Kalibrr `safeWrites` starts empty; every entry (exact host + method + path) needs the user's approval before it is added.

### 2. Failure Register (`FAIL-1..FAIL-15`, mitigations and tests)
| ID | Sev | Failure | Prevention | Test |
|---|---|---|---|---|
| FAIL-1 | **Critical** | Prompt injection clicks Submit | No tools for Claude, fixed action list, write gate + `approval_nonce` (`ADR-1`, `ADR-5`, `SEC-8`) | `TEST-8`, `21`, `22` |
| FAIL-2 | **Critical** | Cross-origin CSRF / DNS rebinding | `127.0.0.1` bind, `Host`/`Origin`, `X-Local-Token`, same-origin `/boot` (`SEC-4`, `SEC-7`) | `TEST-14`, `19` |
| FAIL-3 | **Critical** | Path traversal / spoofed PDF | `%PDF-` bytes, 5 MB max, UUID name, `path.resolve` check (`SEC-10`) | `TEST-4`, `15` |
| FAIL-4 | **Critical** | Secret/cookie/PII leak | `.gitignore`, password/cookie DOM strip, Pino redaction (`SEC-9`) | `TEST-16` |
| FAIL-5 | **High** | Double-click submit / 2 runs | Atomic `UPDATE ... WHERE status='needs_review'` + `IDX-3` | `TEST-9`, `10` |
| FAIL-6 | **High** | Tracking params defeat dedupe | `normalizeJobUrl()` + `IDX-2` + `IDX-5` | `TEST-6` |
| FAIL-7 | **High** | Runaway DOM loop burns quota | Step/job caps + 3-repeat loop breaker | `TEST-7` |
| FAIL-8 | **High** | Crash orphans lock / `running` row | Startup reconciliation flips all stale active runs to `aborted` and orphaned `needs_review` rows to `draft` | `TEST-17` |
| FAIL-9 | **High** | CSV formula injection | Prefix `= + - @ \t \r` with `'` + RFC 4180 quoting | `TEST-13` |
| FAIL-10 | Medium | Single job DOM timeout | Per-job `try/catch` marks `failed`, continues | `TEST-11` |
| FAIL-11 | Medium | Manual edit breaks validation | Keeps `needs_review` + error PNG (`502`) | `TEST-26` |
| FAIL-12 | Low | Denied notification hides pause | Amber banner + `[ACTION]` title prefix | `TEST-18` |
| FAIL-13 | **Critical** | Submit without `click()` (Enter key, page JS, `fetch`) | No key/JS actions; write gate on all non-`GET` requests (`SEC-8`) | `TEST-21`, `22` |
| FAIL-14 | **High** | Claude CLI inherits user hooks, plugins or `CLAUDE.md` | `--safe-mode` + startup self-check, fail closed (`ADR-5`) | `TEST-20` |
| FAIL-15 | **High** | Portal bans or restricts the account for automation | `PORTAL_POLICY`: LinkedIn manual, Indeed/JobStreet held, low caps and delays (TRD 3.3) | `TEST-23` |

### 3. Post-v1 Feature Log
- `FEAT-1` Remaining 14 portal adapters (Bossjob, Foundit, Jora, WWR, Remote OK, Himalayas, Wellfound, Remotive, Upwork, Fiverr, Mynimo, Jobs180, FastJobs, CSC).
- `FEAT-2` Optional Gmail/Calendar OAuth interview scheduling.
- `FEAT-3` Job-specific CV tailoring suggestions.

### 4. Decisions (2026-12-28; no open questions)
- `OQ-1` **Decided:** Indeed PH and JobStreet stay held. Manual add only; Indeed pre-fill stays off in all cases.
- `OQ-2` **Decided:** Node.js 24 replaces Node.js 20, which reached end of life in April 2026.
- `OQ-3` **Decided:** the January 8, 2027 order and cuts (section 1) are approved.
