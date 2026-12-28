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

CREATE INDEX idx_qa_snippets_profile_id ON qa_snippets(profile_id);
