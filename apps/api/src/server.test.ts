import { spawnSync } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { openDatabase } from './db/client.ts';
import { migrate, rollback } from './db/migrate.ts';
import { tempDataDir } from './db/test-database.ts';

// Each test starts a Node process, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 40_000 });

function migratedDataDir(rollbacks = 0) {
  const dataDir = tempDataDir();
  const db = openDatabase(dataDir);
  migrate(db, dataDir);
  if (rollbacks > 0) rollback(db, dataDir, rollbacks);
  db.$client.close();
  return dataDir;
}

function runServer(overrides: Record<string, string> = {}) {
  return spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, 'server.ts')],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        API_PORT: '3001',
        API_HOST: '127.0.0.1',
        WEB_ORIGIN: 'http://127.0.0.1:5173',
        DATA_DIR: migratedDataDir(),
        BROWSER_PROFILE_DIR: 'browser-profile',
        CLAUDE_CLI_BIN: 'claude',
        LOG_LEVEL: 'silent',
        ...overrides,
      },
    },
  );
}

test('startup fails with a clear message when API_HOST is 0.0.0.0', () => {
  const result = runServer({ API_HOST: '0.0.0.0' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('API_HOST: must be 127.0.0.1');
});

test('startup fails with a clear message when the port is in use', async () => {
  const blocker = createServer();
  await new Promise<void>((resolve) =>
    blocker.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = blocker.address() as AddressInfo;
  try {
    const result = runServer({ API_PORT: String(port) });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Port ${port} is already in use`);
  } finally {
    blocker.close();
  }
});

test('startup stops on a database with pending migrations', () => {
  const result = runServer({ DATA_DIR: migratedDataDir(1) });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('migration 6 of 7');
  expect(result.stderr).toContain('Run pnpm db:migrate');
});
