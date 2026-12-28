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

CREATE UNIQUE INDEX uq_agent_runs_single_active ON agent_runs((1)) WHERE status IN ('running','waiting_for_user','paused');
