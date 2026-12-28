import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { migrate } from './migrate.ts';
import { tempDatabase, tempDataDir } from './test-database.ts';

// Each test starts a Node process, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 15_000 });

function migratedDataDir() {
  const dataDir = tempDataDir();
  migrate(tempDatabase(dataDir), dataDir);
  return dataDir;
}

function runCli(dataDir: string, ...args: string[]) {
  return spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, 'cli.ts'), ...args],
    {
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        ...process.env,
        API_PORT: '3001',
        API_HOST: '127.0.0.1',
        WEB_ORIGIN: 'http://127.0.0.1:5173',
        DATA_DIR: dataDir,
        BROWSER_PROFILE_DIR: 'browser-profile',
        CLAUDE_CLI_BIN: 'claude',
        LOG_LEVEL: 'silent',
      },
    },
  );
}

test('migrate creates the database under DATA_DIR', () => {
  const dataDir = tempDataDir();
  const result = runCli(dataDir, 'migrate');
  expect(result.stderr).toBe('');
  expect(result.stdout).toContain('Applied: 0005_seed_singletons');
  expect(readdirSync(dataDir)).toContain('jobpilot.db');
});

test('migrate reports when there is nothing to apply', () => {
  const dataDir = migratedDataDir();
  expect(runCli(dataDir, 'migrate').stdout).toBe('Nothing to apply\n');
});

test('backup saves a manual backup', () => {
  const dataDir = migratedDataDir();
  expect(runCli(dataDir, 'backup').stdout).toMatch(/^Saved: .*manual-.*\.bak/);
  expect(readdirSync(path.join(dataDir, 'backups'))).toHaveLength(1);
});

test('rollback undoes the given number of migrations', () => {
  expect(runCli(migratedDataDir(), 'rollback', '2').stdout).toBe(
    'Rolled back: 0005_seed_singletons\nRolled back: 0004_run_steps\n',
  );
});

test.each(['backup', 'rollback'])(
  '%s fails without creating a database when none exists',
  (command) => {
    const dataDir = tempDataDir();
    const result = runCli(dataDir, command);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No database at');
    expect(readdirSync(dataDir)).toEqual([]);
  },
);

test.each(['drop', 'rollback all'])('rejects %s', (...args) => {
  const result = runCli(tempDataDir(), ...args);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Usage:');
});
