-- TBL-5: applications (approval_nonce NEVER serialized to client)
CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  run_id TEXT NULL,
  portal TEXT NOT NULL CHECK (portal IN ('indeed_ph','kalibrr','jobstreet','linkedin')),
  external_url TEXT NOT NULL, normalized_url TEXT NOT NULL,
  company TEXT NOT NULL, job_title TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '', work_setup TEXT NOT NULL DEFAULT '',
  salary TEXT NOT NULL DEFAULT '', eligibility TEXT NOT NULL DEFAULT '',
  deadline TEXT NULL, -- YYYY-MM-DD, NULL when not stated
  required_skills_json TEXT NOT NULL DEFAULT '[]', -- API field: required_skills
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('found','draft','needs_review','applied','interview','offer','rejected','skipped','failed')),
  is_manual INTEGER NOT NULL DEFAULT 0 CHECK (is_manual IN (0, 1)),
  filled_fields_json TEXT NOT NULL DEFAULT '[]',
  review_screenshot_name TEXT NULL,
  approval_nonce TEXT NULL, approved_at TEXT NULL,
  interview_at TEXT NULL, interview_link TEXT NULL,
  notes TEXT NOT NULL DEFAULT '', applied_at TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (portal <> 'linkedin' OR is_manual = 1),
  FOREIGN KEY (run_id) REFERENCES agent_runs(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX uq_applications_norm_url_active ON applications(normalized_url) WHERE status != 'failed';
CREATE INDEX idx_applications_status_updated ON applications(status, updated_at DESC);
CREATE INDEX idx_applications_portal_company_title ON applications(portal, lower(company), lower(job_title));
