// Column names and types only. CHECKs, foreign keys and indexes live in
// migrations/*.sql, which is what creates the tables. schema.test.ts fails if
// the two disagree.
import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
const createdAt = text('created_at').notNull().default(now);
const updatedAt = text('updated_at')
  .notNull()
  .default(now)
  // Runs in code on every Drizzle update, so no route can forget it.
  .$onUpdate(() => new Date().toISOString());

export const candidateProfile = sqliteTable('candidate_profile', {
  id: integer('id').primaryKey(),
  fullName: text('full_name').notNull().default(''),
  email: text('email').notNull().default(''),
  phone: text('phone').notNull().default(''),
  location: text('location').notNull().default(''),
  summary: text('summary').notNull().default(''),
  skillsJson: text('skills_json').notNull().default('[]'),
  linksJson: text('links_json').notNull().default('[]'),
  targetHours: integer('target_hours'),
  preferredSetup: text('preferred_setup').notNull().default(''),
  cvFileName: text('cv_file_name'),
  cvStoredName: text('cv_stored_name'),
  cvText: text('cv_text').notNull().default(''),
  createdAt,
  updatedAt,
});

export const qaSnippets = sqliteTable('qa_snippets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  profileId: integer('profile_id').notNull().default(1),
  questionPattern: text('question_pattern').notNull(),
  answerText: text('answer_text').notNull(),
  createdAt,
  updatedAt,
});

export const agentRuns = sqliteTable('agent_runs', {
  id: text('id').primaryKey(),
  goalPrompt: text('goal_prompt').notNull(),
  portalsJson: text('portals_json').notNull(),
  mode: text('mode', { enum: ['search_only', 'prepare'] })
    .notNull()
    .default('prepare'),
  status: text('status', {
    enum: [
      'running',
      'waiting_for_user',
      'paused',
      'completed',
      'aborted',
      'failed',
    ],
  })
    .notNull()
    .default('running'),
  maxJobs: integer('max_jobs').notNull(),
  maxStepsPerJob: integer('max_steps_per_job').notNull(),
  jobsFoundCount: integer('jobs_found_count').notNull().default(0),
  jobsAppliedCount: integer('jobs_applied_count').notNull().default(0),
  jobsSkippedCount: integer('jobs_skipped_count').notNull().default(0),
  jobsFailedCount: integer('jobs_failed_count').notNull().default(0),
  pauseReason: text('pause_reason'),
  startedAt: text('started_at').notNull().default(now),
  endedAt: text('ended_at'),
  createdAt,
  updatedAt,
});

export const applications = sqliteTable('applications', {
  id: text('id').primaryKey(),
  runId: text('run_id'),
  portal: text('portal', {
    enum: [
      'indeed_ph',
      'kalibrr',
      'jobstreet',
      'linkedin',
      'greenhouse',
      'lever',
      'ashby',
    ],
  }).notNull(),
  externalUrl: text('external_url').notNull(),
  normalizedUrl: text('normalized_url').notNull(),
  company: text('company').notNull(),
  jobTitle: text('job_title').notNull(),
  location: text('location').notNull().default(''),
  workSetup: text('work_setup').notNull().default(''),
  salary: text('salary').notNull().default(''),
  eligibility: text('eligibility').notNull().default(''),
  /** YYYY-MM-DD, null when not stated */
  deadline: text('deadline'),
  requiredSkillsJson: text('required_skills_json').notNull().default('[]'),
  status: text('status', {
    enum: [
      'found',
      'preparing',
      'draft',
      'needs_review',
      'applied',
      'interview',
      'offer',
      'rejected',
      'skipped',
      'failed',
    ],
  })
    .notNull()
    .default('draft'),
  isManual: integer('is_manual', { mode: 'boolean' }).notNull().default(false),
  filledFieldsJson: text('filled_fields_json').notNull().default('[]'),
  reviewScreenshotName: text('review_screenshot_name'),
  /** Never send this to the client. */
  approvalNonce: text('approval_nonce'),
  approvedAt: text('approved_at'),
  interviewAt: text('interview_at'),
  interviewLink: text('interview_link'),
  notes: text('notes').notNull().default(''),
  appliedAt: text('applied_at'),
  createdAt,
  updatedAt,
  /** Method and address the reviewed form sends to. */
  formTarget: text('form_target'),
  reviewError: text('review_error'),
  /** Untrusted text, pasted by the user or from a public job feed. */
  jobDescription: text('job_description').notNull().default(''),
  /** YYYY-MM-DD */
  followUpOn: text('follow_up_on'),
  kitJson: text('kit_json'),
});

const source = text('source', {
  enum: ['greenhouse', 'lever', 'ashby'],
}).notNull();

export const watchedCompanies = sqliteTable('watched_companies', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  source,
  slug: text('slug').notNull(),
  lastSyncedAt: text('last_synced_at'),
  lastError: text('last_error'),
  createdAt,
});

export const discoveredJobs = sqliteTable('discovered_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  watchedCompanyId: integer('watched_company_id').notNull(),
  source,
  externalId: text('external_id').notNull(),
  company: text('company').notNull(),
  title: text('title').notNull(),
  location: text('location').notNull().default(''),
  isRemote: integer('is_remote', { mode: 'boolean' }).notNull().default(false),
  url: text('url').notNull(),
  description: text('description').notNull().default(''),
  postedAt: text('posted_at'),
  createdAt,
});

export const runSteps = sqliteTable('run_steps', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: text('run_id').notNull(),
  applicationId: text('application_id'),
  stepNumber: integer('step_number').notNull(),
  actionType: text('action_type', {
    enum: [
      'navigate',
      'search',
      'click',
      'fill',
      'select',
      'check',
      'upload_cv',
      'extract_job',
      'skip_job',
      'ask_user',
      'finish',
      'duplicate_skip',
      'needs_review',
      'submit_approved',
      'submit_blocked',
      'captcha_detected',
      'login_required',
      'error',
      'system',
    ],
  }).notNull(),
  targetUrl: text('target_url'),
  detailText: text('detail_text').notNull().default(''),
  status: text('status', { enum: ['ok', 'warn', 'error'] })
    .notNull()
    .default('ok'),
  screenshotName: text('screenshot_name'),
  createdAt,
});

export const appSettings = sqliteTable('app_settings', {
  id: integer('id').primaryKey(),
  defaultMaxJobs: integer('default_max_jobs').notNull().default(10),
  defaultMaxStepsPerJob: integer('default_max_steps_per_job')
    .notNull()
    .default(25),
  actionDelayMinMs: integer('action_delay_min_ms').notNull().default(2000),
  actionDelayMaxMs: integer('action_delay_max_ms').notNull().default(6000),
  theme: text('theme', { enum: ['dark', 'light'] })
    .notNull()
    .default('dark'),
  notificationsEnabled: integer('notifications_enabled', { mode: 'boolean' })
    .notNull()
    .default(true),
  createdAt,
  updatedAt,
});
