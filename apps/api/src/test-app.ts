import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { chromium, type BrowserContext } from 'playwright';
import { onTestFinished } from 'vitest';
import { buildApp } from './app.ts';
import { BrowserManager } from './browser/browser-manager.ts';
import type { Env } from './config/env.ts';
import { migrate } from './db/migrate.ts';
import { tempDatabase, tempDataDir } from './db/test-database.ts';
import type { FetchJson } from './services/fetch-json.ts';
import type { ActionDelay, Claude } from './services/run-orchestrator.ts';

export function testEnv(dataDir: string): Env {
  return {
    API_PORT: 3001,
    API_HOST: '127.0.0.1',
    WEB_ORIGIN: 'http://127.0.0.1:5173',
    DATA_DIR: dataDir,
    BROWSER_PROFILE_DIR: path.join(dataDir, 'browser-profile'),
    CLAUDE_CLI_BIN: 'claude',
    CLAUDE_MODEL: 'sonnet',
    LOG_LEVEL: 'silent',
  };
}

/**
 * A browser with no window that reaches only `origin`, if given. The default
 * is Chromium's light headless shell. Only the full 'chromium' locks its profile.
 */
export function testBrowser(
  profileDir: string,
  origin?: string,
  channel?: 'chromium',
) {
  const browser = new BrowserManager(profileDir, async (folder, options) => {
    const routeFake = (context: BrowserContext) =>
      context.route('**/*', (route) =>
        origin && new URL(route.request().url()).origin === origin
          ? route.fallback()
          : route.fulfill({
              contentType: 'text/html',
              body: '<title>Fake</title>',
            }),
      );
    const context = await chromium.launchPersistentContext(folder, {
      ...options,
      ...(channel && { channel }),
      headless: true,
    });
    await routeFake(context);
    const launched = context.browser();
    if (launched) {
      const newContext = launched.newContext.bind(launched);
      launched.newContext = async (newOptions) => {
        const child = await newContext(newOptions);
        await routeFake(child);
        return child;
      };
    }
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
export async function testApp(
  overrides: Partial<Env> = {},
  claude?: Claude,
  actionDelay?: ActionDelay,
  fetchJson: FetchJson = () =>
    Promise.reject(new Error('Tests must not use the network.')),
) {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const env = { ...testEnv(dataDir), ...overrides };
  const browser = testBrowser(env.BROWSER_PROFILE_DIR, env.TEST_PORTAL_ORIGIN);
  const app = buildApp(env, db, browser, claude, actionDelay, fetchJson);
  onTestFinished(() => app.close());
  const headers = { host, 'x-local-token': await fetchToken(app) };
  return { app, db, browser, dataDir, headers };
}
