import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Db } from './client.ts';

export const migrationsDir = path.join(import.meta.dirname, 'migrations');

const keptBackups = 5;

// PRAGMA user_version holds the number of applied migrations. It is part of
// the transaction, so it always agrees with the schema.
const appliedCount = (db: Db) =>
  db.$client.pragma('user_version', { simple: true }) as number;

function migrationNames(folder: string) {
  return readdirSync(folder)
    .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
    .map((file) => path.basename(file, '.sql'))
    .sort();
}

function runFile(db: Db, file: string, newVersion: number) {
  const sql = readFileSync(file, 'utf8');
  try {
    db.$client
      .transaction(() => {
        db.$client.exec(sql);
        db.$client.pragma(`user_version = ${newVersion}`);
      })
      .immediate();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${path.basename(file, '.sql')} failed and was rolled back: ${reason}`,
      { cause: error },
    );
  }
}

/** Manual backups are never deleted; only the newest pre-migration ones are kept. */
export function backup(
  db: Db,
  dataDir: string,
  kind: 'manual' | 'pre-migration',
) {
  const folder = path.join(dataDir, 'backups');
  mkdirSync(folder, { recursive: true });
  const timestamp = new Date().toISOString().replaceAll(':', '-');
  const file = path.join(folder, `${kind}-${timestamp}.bak`);
  db.$client.prepare('VACUUM INTO ?').run(file);

  const old = readdirSync(folder)
    .filter((name) => /^pre-migration-.*\.bak$/.test(name))
    .sort()
    .slice(0, -keptBackups);
  for (const name of old) rmSync(path.join(folder, name));
  return file;
}

export function assertMigrated(db: Db, folder = migrationsDir) {
  const applied = appliedCount(db);
  const total = migrationNames(folder).length;
  if (applied < total) {
    throw new Error(
      `Database is at migration ${applied} of ${total}. Run pnpm db:migrate.`,
    );
  }
  if (applied > total) {
    throw new Error(
      `Database is at migration ${applied}, but this code knows ${total}. Update JobPilot or restore a backup.`,
    );
  }
}

export function migrate(db: Db, dataDir: string, folder = migrationsDir) {
  const applied = appliedCount(db);
  const pending = migrationNames(folder).slice(applied);
  if (pending.length > 0 && applied > 0) backup(db, dataDir, 'pre-migration');
  pending.forEach((name, index) =>
    runFile(db, path.join(folder, `${name}.sql`), applied + index + 1),
  );
  return pending;
}

export function rollback(db: Db, dataDir: string, steps = 1) {
  const applied = appliedCount(db);
  const undone = migrationNames(migrationsDir)
    .slice(0, applied)
    .reverse()
    .slice(0, steps);
  if (undone.length > 0) backup(db, dataDir, 'pre-migration');
  undone.forEach((name, index) =>
    runFile(
      db,
      path.join(migrationsDir, `${name}.down.sql`),
      applied - index - 1,
    ),
  );
  return undone;
}
