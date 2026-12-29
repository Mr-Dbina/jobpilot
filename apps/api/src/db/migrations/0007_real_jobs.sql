-- TBL-7: watched_companies
CREATE TABLE watched_companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK (source IN ('greenhouse','lever','ashby')),
  slug TEXT NOT NULL CHECK (length(trim(slug)) > 0),
  last_synced_at TEXT NULL, last_error TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX uq_watched_companies_source_slug ON watched_companies(source, lower(slug));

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

-- SQLite cannot change a CHECK, so applications is rebuilt with three more
-- portals and one more status. Dropping the old table clears the link in
-- run_steps (ON DELETE SET NULL), so the links are kept aside and put back.
CREATE TABLE step_links AS
  SELECT id, application_id FROM run_steps WHERE application_id IS NOT NULL;

CREATE TABLE applications_new (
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
INSERT INTO applications_new SELECT *, '', NULL, NULL FROM applications;
DROP TABLE applications;
ALTER TABLE applications_new RENAME TO applications;

CREATE UNIQUE INDEX uq_applications_norm_url_active ON applications(normalized_url) WHERE status != 'failed';
CREATE INDEX idx_applications_status_updated ON applications(status, updated_at DESC);
CREATE INDEX idx_applications_portal_company_title ON applications(portal, lower(company), lower(job_title));

UPDATE run_steps SET application_id = step_links.application_id
  FROM step_links WHERE step_links.id = run_steps.id;
DROP TABLE step_links;
