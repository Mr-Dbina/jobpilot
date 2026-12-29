import { cpSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { expect, test } from 'vitest';
import type { Db } from './client.ts';
import { backup, migrate, migrationsDir, rollback } from './migrate.ts';
import { tempDatabase, tempDataDir } from './test-database.ts';

const allMigrations = [
  '0001_profile_settings',
  '0002_agent_runs',
  '0003_applications',
  '0004_run_steps',
  '0005_seed_singletons',
  '0006_review',
  '0007_real_jobs',
];

const version = (db: Db) =>
  db.$client.pragma('user_version', { simple: true }) as number;

const objects = (db: Db) =>
  db.$client
    .prepare(
      `SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name`,
    )
    .all();

const backups = (dataDir: string) =>
  readdirSync(path.join(dataDir, 'backups')).sort();

test('every connection uses WAL and enforces foreign keys', () => {
  const dataDir = tempDataDir();
  for (const db of [tempDatabase(dataDir), tempDatabase(dataDir)]) {
    expect(db.$client.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
  }
});

test('up, down, up gives the same schema and leaves nothing behind', () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);

  expect(migrate(db, dataDir)).toEqual(allMigrations);
  const schema = objects(db);
  expect(schema).toHaveLength(15); // 8 tables and 7 indexes

  expect(rollback(db, dataDir, 7)).toEqual(allMigrations.toReversed());
  expect(objects(db)).toEqual([]);
  expect(version(db)).toBe(0);

  expect(migrate(db, dataDir)).toEqual(allMigrations);
  expect(objects(db)).toEqual(schema);
});

test('each down migration undoes exactly its own up migration', () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const counts = [];
  while (version(db) > 0) {
    rollback(db, dataDir);
    counts.push(objects(db).length);
  }
  expect(counts).toEqual([12, 12, 12, 10, 6, 4, 0]);
});

test('0007 keeps applications and their run steps, both ways', () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  rollback(db, dataDir);
  db.$client.exec(`
    INSERT INTO agent_runs (id, goal_prompt, portals_json, max_jobs, max_steps_per_job) VALUES ('r', 'g', '[]', 5, 5);
    INSERT INTO applications (id, run_id, portal, external_url, normalized_url, company, job_title, status, approval_nonce, form_target)
      VALUES ('a', 'r', 'kalibrr', 'https://jobs.test/1', 'https://jobs.test/1', 'Mayon', 'Intern', 'needs_review', 'nonce', 'POST https://jobs.test/');
    INSERT INTO run_steps (run_id, application_id, step_number, action_type) VALUES ('r', 'a', 1, 'fill'), ('r', NULL, 2, 'finish');
  `);
  const steps = () => db.$client.prepare('SELECT * FROM run_steps').all();
  const rows = () => db.$client.prepare('SELECT * FROM applications').all();
  const before = { steps: steps(), rows: rows() };

  migrate(db, dataDir);
  expect(steps()).toEqual(before.steps);
  expect(rows()).toMatchObject(before.rows);
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  db.$client.exec(`
    INSERT INTO applications (id, portal, external_url, normalized_url, company, job_title, is_manual)
      VALUES ('ats', 'lever', 'https://jobs.test/2', 'https://jobs.test/2', 'Mayon', 'Intern', 1)`);

  // The older schema has no place for a job from a public feed.
  rollback(db, dataDir);
  expect(steps()).toEqual(before.steps);
  expect(rows()).toEqual(before.rows);
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
});

test('a second migrate changes nothing and makes no backup', () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  db.$client.exec(`UPDATE candidate_profile SET full_name = 'Kept'`);

  expect(migrate(db, dataDir)).toEqual([]);
  expect(readdirSync(dataDir)).not.toContain('backups');
  expect(
    db.$client.prepare('SELECT full_name FROM candidate_profile').all(),
  ).toEqual([{ full_name: 'Kept' }]);
});

test('a migration that fails midway is rolled back and earlier ones stay', () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  const folder = path.join(dataDir, 'migrations');
  cpSync(migrationsDir, folder, { recursive: true });
  writeFileSync(
    path.join(folder, '0006_broken.sql'),
    'CREATE TABLE half_done (id INTEGER); INSERT INTO missing_table VALUES (1);',
  );

  expect(() => migrate(db, dataDir, folder)).toThrow(
    '0006_broken failed and was rolled back: no such table: missing_table',
  );
  expect(version(db)).toBe(5);
  expect(JSON.stringify(objects(db))).not.toContain('half_done');
});

test('migrating an existing database first backs up its data', () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  rollback(db, dataDir, 3);
  db.$client.exec(
    `INSERT INTO candidate_profile (id, full_name) VALUES (1, 'Before')`,
  );
  migrate(db, dataDir);

  const newest = new Database(
    path.join(dataDir, 'backups', backups(dataDir).at(-1)!),
    { readonly: true },
  );
  try {
    expect(newest.pragma('user_version', { simple: true })).toBe(4);
    expect(
      newest.prepare('SELECT full_name FROM candidate_profile').all(),
    ).toEqual([{ full_name: 'Before' }]);
  } finally {
    newest.close();
  }
});

test('keeps the 5 newest migration backups and every manual backup', () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const manual = path.basename(backup(db, dataDir, 'manual'));
  rollback(db, dataDir);
  const oldest = backups(dataDir).find((name) => name !== manual);
  for (let i = 0; i < 3; i++) {
    migrate(db, dataDir);
    rollback(db, dataDir);
  }

  const kept = backups(dataDir);
  expect(kept).toHaveLength(6);
  expect(kept).toContain(manual);
  expect(kept).not.toContain(oldest);
});
