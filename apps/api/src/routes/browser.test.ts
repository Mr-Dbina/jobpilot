import path from 'node:path';
import { chromium } from 'playwright';
import { expect, test, vi } from 'vitest';
import { testApp, testBrowser } from '../test-app.ts';

vi.setConfig({ testTimeout: 30_000 });

type Setup = Awaited<ReturnType<typeof testApp>>;

const launch = ({ app, headers }: Setup, portal: string) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/browser/launch',
    headers,
    payload: { portal },
  });
const status = async ({ app, headers }: Setup) =>
  (await app.inject({ url: '/api/v1/browser/status', headers })).json<{
    data: Record<string, unknown>;
  }>().data;

test('launch opens the browser and status reports it', async () => {
  const setup = await testApp();
  expect(await status(setup)).toMatchObject({ browser: 'closed' });
  const response = await launch(setup, 'kalibrr');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ data: { browser: 'open' } });
  expect(await status(setup)).toMatchObject({
    browser: 'open',
    chromium: { installed: true },
  });
});

test('status says when runs use the test portal', async () => {
  expect(await status(await testApp())).toMatchObject({ test_portal: false });
  const TEST_PORTAL_ORIGIN = 'http://127.0.0.1:4100';
  expect(await status(await testApp({ TEST_PORTAL_ORIGIN }))).toMatchObject({
    test_portal: true,
  });
});

test.each(['linkedin', 'indeed_ph', 'jobstreet'])(
  'launch refuses %s and starts no browser',
  async (portal) => {
    const setup = await testApp();
    const response = await launch(setup, portal);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: 'PORTAL_NOT_AUTOMATED' },
    });
    expect(await status(setup)).toMatchObject({ browser: 'closed' });
  },
);

test('launch refuses an unknown portal', async () => {
  const response = await launch(await testApp(), 'https://evil.example');
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({
    error: { code: 'VALIDATION_ERROR' },
  });
});

test('launch returns 409 PROFILE_LOCKED when the profile is in use', async () => {
  const setup = await testApp();
  const profileDir = path.join(setup.dataDir, 'browser-profile');
  await testBrowser(profileDir, undefined, 'chromium').open();
  const response = await launch(setup, 'kalibrr');
  expect(response.statusCode).toBe(409);
  expect(response.json()).toMatchObject({ error: { code: 'PROFILE_LOCKED' } });
  expect(await status(setup)).toMatchObject({ browser: 'locked' });
});

test('missing Chromium: launch and status show the install command', async () => {
  vi.spyOn(chromium, 'executablePath').mockReturnValue('Z:/missing/chrome.exe');
  const setup = await testApp();
  const response = await launch(setup, 'kalibrr');
  expect(response.statusCode).toBe(503);
  expect(response.body).toContain('playwright install chromium');
  expect(await status(setup)).toMatchObject({
    chromium: {
      installed: false,
      install_command: expect.stringContaining('install chromium') as string,
    },
  });
  vi.restoreAllMocks();
});

test('a missing Claude CLI is reported and the app still runs', async () => {
  const setup = await testApp({ CLAUDE_CLI_BIN: 'no-such-claude' });
  expect(await status(setup)).toMatchObject({
    claude: { status: 'missing', version: null, isolation: 'not_checked' },
  });
});

test('a program that is not Claude is reported as failed', async () => {
  const setup = await testApp({ CLAUDE_CLI_BIN: process.execPath });
  expect(await status(setup)).toMatchObject({
    claude: { status: 'failed', version: null },
  });
});
