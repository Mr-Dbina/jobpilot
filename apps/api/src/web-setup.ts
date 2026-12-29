// Runs the real web app in a headless browser, on the real API and test portal.
import { randomUUID } from 'node:crypto';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import type { ClaudeStatus } from '@jobpilot/shared';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, onTestFinished, vi } from 'vitest';
import { buildApp } from './app.ts';
import { migrate } from './db/migrate.ts';
import { applications } from './db/schema.ts';
import { tempDatabase, tempDataDir } from './db/test-database.ts';
import { seedDemo } from './demo-data.ts';
import { jobs, startTestPortal } from './portals/test-portal.ts';
import type { FetchJson } from './services/fetch-json.ts';
import type { Claude } from './services/run-orchestrator.ts';
import { testBrowser, testEnv } from './test-app.ts';

let apiPort: number;
export let origin: string;
let vite: ViteDevServer;
let browser: Browser;

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createNetServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

export function startWeb() {
  beforeAll(async () => {
    apiPort = await freePort();
    origin = `http://127.0.0.1:${await freePort()}`;
    // vite.config.ts reads both.
    vi.stubEnv('API_PORT', String(apiPort));
    vi.stubEnv('WEB_ORIGIN', origin);
    vite = await createServer({
      root: path.resolve(import.meta.dirname, '../../web'),
      // The proxy logs an error whenever a test stops the API.
      logLevel: 'silent',
    });
    await vite.listen();
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
    await vite?.close();
    vi.unstubAllEnvs();
  });
}

const reason = 'test';
export const first = jobs[0];

/** Saves job 1, then waits for `release` before it ends the run. */
function scriptedClaude() {
  let calls = 0;
  let release = () => undefined as void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const status = () =>
    Promise.resolve<ClaudeStatus>({
      status: 'ok',
      version: '2.1.358',
      message: null,
      isolation: 'isolated',
    });
  const nextStep = async (prompt: string) => {
    calls += 1;
    const ref = new RegExp(`"${first.title}".*\\[ref=(\\w+)\\]`).exec(prompt);
    if (calls === 1) {
      return {
        step: { action: 'search', query: 'intern', location: '', reason },
      };
    }
    if (calls === 2) {
      return { step: { action: 'navigate', ref: ref?.[1], reason } };
    }
    if (calls === 3) {
      return {
        step: {
          action: 'extract_job',
          job_title: first.title,
          company: first.company,
          location: first.location,
          work_setup: '',
          salary: '',
          deadline_text: '',
          eligibility: '',
          required_skills: [],
          reason,
        },
      };
    }
    await released;
    return { step: { action: 'finish', reason } };
  };
  return { release, status, checkIsolation: status, nextStep };
}

export async function setUp(
  prepares?: (site: Awaited<ReturnType<typeof startTestPortal>>) => Claude,
  fetchJson: FetchJson = () =>
    Promise.reject(new Error('Tests must not use the network.')),
) {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const site = await startTestPortal();
  onTestFinished(site.close);
  const claude = scriptedClaude();
  seedDemo(db, dataDir);
  const env = {
    ...testEnv(dataDir),
    API_PORT: apiPort,
    WEB_ORIGIN: origin,
    TEST_PORTAL_ORIGIN: site.origin,
  };
  const startApi = async () => {
    const agentBrowser = testBrowser(env.BROWSER_PROFILE_DIR, site.origin);
    const app = buildApp(
      env,
      db,
      agentBrowser,
      prepares?.(site) ?? claude,
      () => Promise.resolve(),
      fetchJson,
    );
    onTestFinished(() => app.close());
    await app.listen({ host: env.API_HOST, port: apiPort });
    return app;
  };
  const app = await startApi();

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  onTestFinished(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return { app, startApi, db, site, claude, page, errors };
}

export const seed = (
  db: Awaited<ReturnType<typeof setUp>>['db'],
  values: Partial<typeof applications.$inferInsert> = {},
) =>
  db
    .insert(applications)
    .values({
      id: randomUUID(),
      portal: 'kalibrr',
      externalUrl: 'https://jobs.test/1',
      normalizedUrl: `https://jobs.test/${randomUUID()}`,
      company: 'Mayon Labs',
      jobTitle: 'Software Intern',
      status: 'found',
      ...values,
    })
    .run();

/** Pages that are not open stay loaded but hidden, and may hold the same text. */
export const seen = (page: Page, text: string | RegExp) =>
  page.getByText(text).filter({ visible: true }).first().waitFor();
