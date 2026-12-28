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

CREATE INDEX idx_run_steps_run_id_id ON run_steps(run_id, id ASC);
