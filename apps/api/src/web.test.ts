// The real web app in a headless browser, against the real API and test portal.
import { randomUUID } from 'node:crypto';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import type { ClaudeStatus } from '@jobpilot/shared';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest';
import { buildApp } from './app.ts';
import { migrate } from './db/migrate.ts';
import { applications } from './db/schema.ts';
import { tempDatabase, tempDataDir } from './db/test-database.ts';
import { jobs, startTestPortal } from './portals/test-portal.ts';
import { testBrowser, testEnv } from './test-app.ts';

vi.setConfig({ testTimeout: 60_000 });

let apiPort: number;
let origin: string;
let vite: ViteDevServer;
let browser: Browser;

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createNetServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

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

const reason = 'test';
const first = jobs[0];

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

async function setUp() {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const site = await startTestPortal();
  onTestFinished(site.close);
  const claude = scriptedClaude();
  const env = {
    ...testEnv(dataDir),
    API_PORT: apiPort,
    WEB_ORIGIN: origin,
    TEST_PORTAL_ORIGIN: site.origin,
  };
  const startApi = async () => {
    const agentBrowser = testBrowser(env.BROWSER_PROFILE_DIR, site.origin);
    const app = buildApp(env, db, agentBrowser, claude, () =>
      Promise.resolve(),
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
  return { app, startApi, db, claude, page, errors };
}

const seed = (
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

const seen = (page: Page, text: string | RegExp) =>
  page.getByText(text).first().waitFor();

test('a run streams, survives a reload, refuses a second start and saves rows', async () => {
  const { page, claude, errors } = await setUp();
  await page.goto(origin);
  await seen(page, 'No runs yet.');
  await seen(page, 'Demo data.');

  await page.getByRole('button', { name: 'Find 5 software' }).click();
  await page.getByRole('button', { name: 'Start run' }).click();
  await seen(page, `Saved: ${first.title}`);
  await seen(page, '1 of 20');

  await page.reload();
  await seen(page, `Saved: ${first.title}`);
  await page.getByRole('button', { name: 'Pause' }).waitFor();
  expect(await page.getByText('Run started').count()).toBe(1);
  expect(errors).toEqual([]);

  await page.getByLabel('Goal', { exact: true }).fill('Another goal');
  await page.getByRole('button', { name: 'Start run' }).click();
  await seen(page, 'A run is already active. Stop it first.');

  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('button', { name: 'Pause' }).waitFor();
  claude.release();
  await seen(page, 'Completed');

  await page.getByRole('link', { name: 'See the openings' }).click();
  await page.getByRole('button', { name: first.title }).waitFor();
  await seen(page, 'Test portal (demo)');
  await page.getByRole('link', { name: 'Run console' }).click();
  expect(await page.getByLabel('Goal', { exact: true }).inputValue()).toBe(
    'Another goal',
  );
});

test('Stop ends a run', async () => {
  const { page } = await setUp();
  await page.goto(origin);
  await page.getByLabel('Goal', { exact: true }).fill('Find jobs');
  await page.getByRole('button', { name: 'Start run' }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await seen(page, 'Stopped by the user.');
  await seen(page, 'Aborted');
  expect(await page.getByRole('button', { name: 'Stop' }).count()).toBe(0);
});

test('an interview date survives a reload, and rows are added and deleted', async () => {
  const { page, db, errors } = await setUp();
  seed(db);
  await page.goto(`${origin}/applications`);
  await page.getByRole('button', { name: 'Software Intern' }).click();
  const panel = page.getByRole('dialog');
  await panel.getByLabel('Status').selectOption('interview');
  await panel.getByLabel('Interview date and time').fill('2027-01-12T10:00');
  await panel.getByRole('button', { name: 'Save' }).click();
  await seen(page, 'Changes saved.');

  await page.reload();
  await page.getByRole('button', { name: 'Software Intern' }).click();
  expect(await panel.getByLabel('Status').inputValue()).toBe('interview');
  expect(await panel.getByLabel('Interview date and time').inputValue()).toBe(
    '2027-01-12T10:00',
  );
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Add job' }).click();
  await panel.getByLabel('Job link').fill('https://www.linkedin.com/jobs/1');
  await panel.getByLabel('Job title').fill('AI Intern');
  await panel.getByLabel('Company').fill('Tala');
  await panel.getByRole('button', { name: 'Save' }).click();
  await seen(page, /Job added\. 2 rows/);

  await page.getByLabel('Search').fill('tala');
  await seen(page, /1 row match/);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'AI Intern' }).click();
  await panel.getByRole('button', { name: 'Delete' }).click();
  await seen(page, 'No rows match');
  expect(db.select().from(applications).all()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('scraped markup is shown as text and unsafe links are not links', async () => {
  const { page, db } = await setUp();
  const jobTitle = '<img src=x onerror="document.title=1"> Intern';
  seed(db, { jobTitle, externalUrl: 'javascript:alert(1)' });
  await page.goto(`${origin}/applications`);
  await seen(page, jobTitle);
  await seen(page, 'No web link');
  expect(await page.locator('main img, a[href^="javascript"]').count()).toBe(0);
});

test('shows when the API is gone, keeps typed text and comes back', async () => {
  const { page, app, startApi, db } = await setUp();
  seed(db);
  await page.goto(`${origin}/applications`);
  await page.getByRole('button', { name: 'Software Intern' }).click();
  const panel = page.getByRole('dialog');
  await panel.getByLabel('Notes').fill('Typed text');
  await app.close();
  await panel.getByRole('button', { name: 'Save' }).click();
  await seen(page, 'Disconnected.');
  await seen(page, 'The API did not answer.');
  expect(await panel.getByLabel('Notes').inputValue()).toBe('Typed text');

  // A restart gives a new token, which the page must fetch by itself.
  await startApi();
  await page
    .getByText('Disconnected.')
    .waitFor({ state: 'detached', timeout: 15_000 });
  await panel.getByRole('button', { name: 'Save' }).click();
  await seen(page, 'Changes saved.');
  expect(db.select().from(applications).all()).toMatchObject([
    { notes: 'Typed text' },
  ]);
});

test.each([360, 768, 1024, 1440])('fits a width of %i px', async (width) => {
  const { page, db } = await setUp();
  seed(db, { jobTitle: `Intern ${'x'.repeat(200)}`, status: 'needs_review' });
  await page.setViewportSize({ width, height: 800 });
  for (const route of ['/', '/applications']) {
    await page.goto(origin + route);
    await seen(page, route === '/' ? 'No runs yet.' : /1 row/);
    const overflow = await page.evaluate(
      'Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll("main table, main button")].map((e) => e.getBoundingClientRect().right)) - innerWidth',
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
