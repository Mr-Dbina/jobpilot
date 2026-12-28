import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';

export type Db = ReturnType<typeof openDatabase>;

export const databasePath = (dataDir: string) =>
  path.join(dataDir, 'jobpilot.db');

export function openDatabase(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const client = new Database(databasePath(dataDir));
  client.pragma('journal_mode = WAL');
  client.pragma('foreign_keys = ON');
  return drizzle({ client });
}
