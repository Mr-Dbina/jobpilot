import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { chromium } from 'playwright';
import { onTestFinished } from 'vitest';
import { buildApp } from './app.ts';
import { BrowserManager } from './browser/browser-manager.ts';
import type { Env } from './config/env.ts';
import { migrate } from './db/migrate.ts';
import { tempDatabase, tempDataDir } from './db/test-database.ts';

export function testEnv(dataDir: string): Env {
  return {
    API_PORT: 3001,
    API_HOST: '127.0.0.1',
    WEB_ORIGIN: 'http://127.0.0.1:5173',
    DATA_DIR: dataDir,
    BROWSER_PROFILE_DIR: path.join(dataDir, 'browser-profile'),
    CLAUDE_CLI_BIN: 'claude',
    LOG_LEVEL: 'silent',
  };
}

/** The real Chromium, but with no window and no network access. */
export function testBrowser(profileDir: string) {
  const browser = new BrowserManager(profileDir, async (folder, options) => {
    const context = await chromium.launchPersistentContext(folder, {
      ...options,
      channel: 'chromium',
      headless: true,
    });
    await context.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Fake</title>' }),
    );
    return context;
  });
  onTestFinished(() => browser.close());
  return browser;
}

export const host = '127.0.0.1:3001';

/** The headers a browser sends for GET /boot from the web app. */
export const bootHeaders = { host, 'sec-fetch-site': 'same-origin' };

export async function fetchToken(app: FastifyInstance) {
  const response = await app.inject({ url: '/boot', headers: bootHeaders });
  return response.json<{ data: { token: string } }>().data.token;
}

/** An app on a migrated temporary database, and headers that pass the guard. */
export async function testApp(overrides: Partial<Env> = {}) {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const env = { ...testEnv(dataDir), ...overrides };
  const app = buildApp(env, db, testBrowser(env.BROWSER_PROFILE_DIR));
  onTestFinished(() => app.close());
  const headers = { host, 'x-local-token': await fetchToken(app) };
  return { app, db, dataDir, headers };
}
