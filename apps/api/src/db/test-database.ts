import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';
import { openDatabase } from './client.ts';

export function tempDataDir() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'jobpilot-test-'));
  onTestFinished(() => {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
    } catch (error) {
      // Full Chromium sometimes holds its profile until the test process ends.
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    }
  });
  return dataDir;
}

export function tempDatabase(dataDir = tempDataDir()) {
  const db = openDatabase(dataDir);
  // Hooks run in reverse order, so the file is closed before it is deleted.
  onTestFinished(() => void db.$client.close());
  return db;
}
