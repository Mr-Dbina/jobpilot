-- Deletes the watchlist, the found jobs and every application saved from a
-- public job feed. Rollback takes a backup first.
DROP TABLE discovered_jobs;
DROP TABLE watched_companies;
DELETE FROM applications WHERE portal IN ('greenhouse','lever','ashby');
UPDATE applications SET status = 'found' WHERE status = 'preparing';

CREATE TABLE step_links AS
  SELECT id, application_id FROM run_steps WHERE application_id IS NOT NULL;

CREATE TABLE applications_old (
  id TEXT PRIMARY KEY,
  run_id TEXT NULL,
  portal TEXT NOT NULL CHECK (portal IN ('indeed_ph','kalibrr','jobstreet','linkedin')),
  external_url TEXT NOT NULL, normalized_url TEXT NOT NULL,
  company TEXT NOT NULL, job_title TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '', work_setup TEXT NOT NULL DEFAULT '',
  salary TEXT NOT NULL DEFAULT '', eligibility TEXT NOT NULL DEFAULT '',
  deadline TEXT NULL,
  required_skills_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('found','draft','needs_review','applied','interview','offer','rejected','skipped','failed')),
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
  CHECK (portal <> 'linkedin' OR is_manual = 1),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE SET NULL
);
INSERT INTO applications_old
  SELECT id, run_id, portal, external_url, normalized_url, company, job_title,
    location, work_setup, salary, eligibility, deadline, required_skills_json,
    status, is_manual, filled_fields_json, review_screenshot_name,
    approval_nonce, approved_at, interview_at, interview_link, notes,
    applied_at, created_at, updated_at, form_target, review_error
  FROM applications;
DROP TABLE applications;
ALTER TABLE applications_old RENAME TO applications;

CREATE UNIQUE INDEX uq_applications_norm_url_active ON applications(normalized_url) WHERE status != 'failed';
CREATE INDEX idx_applications_status_updated ON applications(status, updated_at DESC);
CREATE INDEX idx_applications_portal_company_title ON applications(portal, lower(company), lower(job_title));

UPDATE run_steps SET application_id = step_links.application_id
  FROM step_links WHERE step_links.id = run_steps.id;
DROP TABLE step_links;
