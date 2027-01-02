import { spawnSync } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { expect, test, vi } from 'vitest';
import { tempDataDir } from '../db/test-database.ts';
import { testBrowser } from '../test-app.ts';
import { BrowserManager } from './browser-manager.ts';

// Each test starts Chromium at least once.
vi.setConfig({ testTimeout: 30_000 });

const url = 'https://portal.test/login';

test('starts a visible, sandboxed browser on the profile folder', async () => {
  const launch = vi.fn().mockRejectedValue(new Error('stop here'));
  const profileDir = tempDataDir();
  await expect(new BrowserManager(profileDir, launch).open()).rejects.toThrow(
    'stop here',
  );
  expect(launch).toHaveBeenCalledWith(
    profileDir,
    expect.objectContaining({ headless: false, chromiumSandbox: true }),
  );
});

test('a sign-in survives closing and reopening the browser', async () => {
  const profileDir = tempDataDir();
  const first = testBrowser(profileDir);
  const page = await first.open();
  await page.goto(url);
  await page.evaluate(() => {
    document.cookie = 'session=kept; max-age=86400';
    localStorage.setItem('user', 'kept');
  });
  await first.close();
  expect(first.state()).toBe('closed');

  const reopened = await testBrowser(profileDir).open();
  await reopened.goto(url);
  expect(
    await reopened.evaluate(() => [
      document.cookie,
      localStorage.getItem('user'),
    ]),
  ).toEqual(['session=kept', 'kept']);
});

test('a profile in use by another browser gives PROFILE_LOCKED', async () => {
  const profileDir = tempDataDir();
  const owner = testBrowser(profileDir, undefined, 'chromium');
  await owner.open();
  const other = testBrowser(profileDir);
  expect(other.state()).toBe('locked');
  await expect(other.open()).rejects.toMatchObject({
    statusCode: 409,
    code: 'PROFILE_LOCKED',
  });
  expect(owner.state()).toBe('open');

  await owner.close();
  // On a busy computer, Chromium can take a while to exit.
  await vi.waitFor(() => expect(other.state()).toBe('closed'), 15_000);
  await other.open();
  expect(other.state()).toBe('open');
});

test.skipIf(process.platform === 'win32')(
  'a lock left by a crash does not block, a lock from another computer does',
  async () => {
    const lock = (owner: string) => {
      const profileDir = tempDataDir();
      symlinkSync(owner, path.join(profileDir, 'SingletonLock'));
      return testBrowser(profileDir);
    };
    const { pid } = spawnSync(process.execPath, ['--version']);
    const crashed = lock(`${hostname()}-${pid}`);
    expect(crashed.state()).toBe('closed');
    await crashed.open();
    expect(crashed.state()).toBe('open');

    expect(lock(`other-${hostname()}-${process.pid}`).state()).toBe('locked');
  },
);

test('opening twice, even at the same time, uses one browser', async () => {
  const browser = testBrowser(tempDataDir());
  const [first, second] = await Promise.all([browser.open(), browser.open()]);
  expect(second.context()).toBe(first.context());
});

test('notices when the user closes the browser, and can open it again', async () => {
  const browser = testBrowser(tempDataDir());
  const page = await browser.open();
  await page.context().close();
  expect(browser.state()).toBe('closed');
  await browser.open();
  expect(browser.state()).toBe('open');
});

test('closes during a page load', async () => {
  const browser = testBrowser(tempDataDir());
  const page = await browser.open();
  page.goto(url).catch(() => undefined);
  await browser.close();
  expect(browser.state()).toBe('closed');
});

test('names the install command when Chromium is missing', async () => {
  vi.spyOn(chromium, 'executablePath').mockReturnValue('Z:/missing/chrome.exe');
  const browser = testBrowser(tempDataDir());
  await expect(browser.open()).rejects.toMatchObject({
    statusCode: 503,
    code: 'CHROMIUM_NOT_INSTALLED',
    message: expect.stringContaining('playwright install chromium') as string,
  });
  vi.restoreAllMocks();
});
