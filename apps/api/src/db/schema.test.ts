import { type Column, getTableColumns, getTableName } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { migrate } from './migrate.ts';
import {
  agentRuns,
  applications,
  appSettings,
  candidateProfile,
  discoveredJobs,
  qaSnippets,
  runSteps,
  watchedCompanies,
} from './schema.ts';
import { tempDatabase, tempDataDir } from './test-database.ts';

function migrated() {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  return db;
}

const run = (id: string) => ({
  id,
  goalPrompt: 'Find AI internships',
  portalsJson: '["kalibrr"]',
  maxJobs: 10,
  maxStepsPerJob: 25,
});

const application = (id: string) => ({
  id,
  portal: 'kalibrr' as const,
  externalUrl: 'https://example.com/job?utm_source=x',
  normalizedUrl: 'https://example.com/job',
  company: 'Acme',
  jobTitle: 'Intern',
});

describe('Drizzle schema matches the SQL', () => {
  test.each(
    [
      candidateProfile,
      qaSnippets,
      agentRuns,
      applications,
      runSteps,
      appSettings,
      watchedCompanies,
      discoveredJobs,
    ].map((table) => [getTableName(table), table] as const),
  )('%s', (name, table) => {
    const db = migrated();
    const inSql = db.$client
      .prepare(
        `SELECT name, type, "notnull" OR pk AS required, dflt_value IS NOT NULL AS hasDefault, pk
         FROM pragma_table_info(?) ORDER BY cid`,
      )
      .all(name);
    const columns = Object.values<Column>(getTableColumns(table));
    expect(
      columns.map((column) => ({
        name: column.name,
        type: column.getSQLType().toUpperCase(),
        required: Number(column.notNull),
        // An INTEGER PRIMARY KEY fills itself in without a DEFAULT clause.
        hasDefault: Number(column.hasDefault && !column.primary),
        pk: Number(column.primary),
      })),
    ).toEqual(inSql);

    const { sql } = db.$client
      .prepare('SELECT sql FROM sqlite_schema WHERE name = ?')
      .get(name) as { sql: string };
    const checks = [...sql.matchAll(/CHECK \((\w+) IN \(('[^)]+)\)\)/g)].map(
      ([, column, list]) => [column, list.replaceAll("'", '').split(',')],
    );
    expect(
      columns
        .filter((column) => column.enumValues?.length)
        .map((column) => [column.name, column.enumValues]),
    ).toEqual(checks);
  });
});

test('seeds one profile and one settings row with the blueprint defaults', () => {
  const db = migrated();
  expect(db.select().from(candidateProfile).all()).toMatchObject([
    { id: 1, fullName: '', skillsJson: '[]', targetHours: null },
  ]);
  expect(db.select().from(appSettings).all()).toMatchObject([
    {
      id: 1,
      defaultMaxJobs: 10,
      defaultMaxStepsPerJob: 25,
      actionDelayMinMs: 2000,
      actionDelayMaxMs: 6000,
      theme: 'dark',
      notificationsEnabled: true,
    },
  ]);
  expect(db.select().from(appSettings).get()!.createdAt).toMatch(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
  );
});

test.each(['running', 'waiting_for_user', 'paused'] as const)(
  'rejects a second active run while one is %s',
  (status) => {
    const db = migrated();
    db.insert(agentRuns)
      .values({ ...run('a'), status })
      .run();
    expect(() => db.insert(agentRuns).values(run('b')).run()).toThrow(
      /UNIQUE constraint failed/,
    );
  },
);

test('allows a new run once the earlier ones ended', () => {
  const db = migrated();
  for (const status of ['completed', 'aborted', 'failed'] as const) {
    db.insert(agentRuns)
      .values({ ...run(status), status })
      .run();
  }
  db.insert(agentRuns).values(run('next')).run();
  expect(db.select().from(agentRuns).all()).toHaveLength(4);
});

test('rejects a second non-failed application with the same normalized_url', () => {
  const db = migrated();
  db.insert(applications)
    .values({ ...application('failed'), status: 'failed' })
    .run();
  db.insert(applications).values(application('first')).run();
  expect(() =>
    db.insert(applications).values(application('second')).run(),
  ).toThrow('UNIQUE constraint failed: applications.normalized_url');
  expect(() =>
    db.$client.exec(
      `UPDATE applications SET status = 'draft' WHERE id = 'failed'`,
    ),
  ).toThrow('UNIQUE constraint failed: applications.normalized_url');
});

const profile = 'UPDATE candidate_profile SET';
const settings = 'UPDATE app_settings SET';
const runs = 'UPDATE agent_runs SET';
const apps = 'UPDATE applications SET';
const snippet = 'INSERT INTO qa_snippets (question_pattern, answer_text)';
const step = 'INSERT INTO run_steps (run_id, step_number, action_type, status)';

test.each([
  'INSERT INTO candidate_profile (id) VALUES (2)',
  `${profile} target_hours = 0`,
  `${snippet} VALUES (' ', 'a')`,
  `${snippet} VALUES ('q', ' ')`,
  `${runs} goal_prompt = ' '`,
  `${runs} mode = 'auto'`,
  `${runs} status = 'done'`,
  `${runs} max_jobs = 0`,
  `${runs} max_jobs = 26`,
  `${runs} mode = 'search_only', max_jobs = 21`,
  `${runs} max_steps_per_job = 4`,
  `${runs} max_steps_per_job = 51`,
  `${runs} jobs_found_count = -1`,
  `${runs} jobs_applied_count = -1`,
  `${runs} jobs_skipped_count = -1`,
  `${runs} jobs_failed_count = -1`,
  `${apps} portal = 'other'`,
  `${apps} portal = 'linkedin'`,
  `${apps} portal = 'greenhouse'`,
  `${apps} status = 'done'`,
  `${apps} is_manual = 2`,
  `${step} VALUES ('r', 0, 'click', 'ok')`,
  `${step} VALUES ('r', 1, 'press_key', 'ok')`,
  `${step} VALUES ('r', 1, 'click', 'fatal')`,
  'INSERT INTO app_settings (id) VALUES (2)',
  `${settings} default_max_jobs = 26`,
  `${settings} default_max_steps_per_job = 4`,
  `${settings} action_delay_min_ms = 999`,
  `${settings} action_delay_max_ms = 1999`,
  `${settings} theme = 'blue'`,
  `${settings} notifications_enabled = 2`,
])('CHECK rejects: %s', (statement) => {
  const db = migrated();
  db.insert(agentRuns).values(run('r')).run();
  db.insert(applications).values(application('a')).run();
  expect(() => db.$client.exec(statement)).toThrow(/CHECK constraint failed/);
});

test('CHECK accepts the limits and a manual LinkedIn application', () => {
  const db = migrated();
  db.insert(agentRuns)
    .values({ ...run('r'), mode: 'search_only', maxJobs: 20 })
    .run();
  db.$client.exec(`${runs} mode = 'prepare', max_jobs = 25`);
  db.insert(applications)
    .values({ ...application('a'), portal: 'linkedin', isManual: true })
    .run();
  expect(db.select().from(applications).get()!.isManual).toBe(true);
});

test('foreign keys reject orphans, cascade steps and keep applications', () => {
  const db = migrated();
  expect(() =>
    db.$client.exec(`${step} VALUES ('missing', 1, 'click', 'ok')`),
  ).toThrow('FOREIGN KEY constraint failed');

  db.insert(agentRuns).values(run('r')).run();
  db.insert(applications)
    .values({ ...application('a'), runId: 'r' })
    .run();
  const values = { runId: 'r', stepNumber: 1, actionType: 'click' } as const;
  db.insert(runSteps)
    .values({ ...values, applicationId: 'a' })
    .run();

  db.delete(applications).run();
  expect(db.select().from(runSteps).get()!.applicationId).toBeNull();

  db.insert(applications)
    .values({ ...application('b'), runId: 'r' })
    .run();
  db.delete(agentRuns).run();
  expect(db.select().from(runSteps).all()).toEqual([]);
  expect(db.select().from(applications).get()!.runId).toBeNull();

  db.insert(qaSnippets).values({ questionPattern: 'q', answerText: 'a' }).run();
  db.delete(candidateProfile).run();
  expect(db.select().from(qaSnippets).all()).toEqual([]);
});
