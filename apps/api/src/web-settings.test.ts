import { expect, test, vi } from 'vitest';
import { appSettings } from './db/schema.ts';
import { origin, seen, setUp, startWeb } from './web-setup.ts';

vi.setConfig({ testTimeout: 60_000 });
startWeb();

test('edits run defaults and appearance, and keeps the theme across reloads', async () => {
  const { page, db, errors } = await setUp();
  await page.goto(origin);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();

  await page.getByLabel('Default max jobs').waitFor();
  expect(await page.getByLabel('Default max jobs').inputValue()).toBe('10');
  expect(await page.getByLabel('Default max steps per job').inputValue()).toBe(
    '25',
  );
  expect(await page.getByLabel('Action delay min (ms)').inputValue()).toBe(
    '2000',
  );
  expect(await page.getByLabel('Action delay max (ms)').inputValue()).toBe(
    '6000',
  );
  await seen(page, '1 to 25, for Prepare runs only, which use at most 20.');
  await seen(page, 'Chromium: Installed');
  await seen(page, 'Browser window: Closed');
  await seen(page, 'Claude Code CLI: Ready (2.1.358)');
  await seen(page, 'Claude isolation: Passed');

  await page.getByLabel('Default max jobs').fill('7');
  await page.getByLabel('Default max steps per job').fill('30');
  await page.getByLabel('Action delay min (ms)').fill('1500');
  await page.getByLabel('Action delay max (ms)').fill('4000');
  await page.getByText('Light', { exact: true }).click();
  await page.getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await seen(page, 'Settings saved.');

  expect(await page.evaluate('document.documentElement.dataset.theme')).toBe(
    'light',
  );
  expect(
    await page.evaluate('getComputedStyle(document.body).backgroundColor'),
  ).toBe('rgb(245, 245, 245)');
  expect(await page.evaluate('getComputedStyle(document.body).color')).toBe(
    'rgb(23, 23, 23)',
  );
  expect(db.select().from(appSettings).get()).toMatchObject({
    defaultMaxJobs: 7,
    defaultMaxStepsPerJob: 30,
    actionDelayMinMs: 1500,
    actionDelayMaxMs: 4000,
    theme: 'light',
    notificationsEnabled: false,
  });

  await page.reload();
  await page.getByLabel('Default max jobs').waitFor();
  await expect
    .poll(() => page.evaluate('document.documentElement.dataset.theme'))
    .toBe('light');
  expect(await page.getByLabel('Default max jobs').inputValue()).toBe('7');
  expect(await page.getByLabel('Default max steps per job').inputValue()).toBe(
    '30',
  );
  expect(await page.getByLabel('Action delay min (ms)').inputValue()).toBe(
    '1500',
  );
  expect(await page.getByLabel('Action delay max (ms)').inputValue()).toBe(
    '4000',
  );
  expect(await page.getByRole('checkbox').isChecked()).toBe(false);

  await page.getByRole('button', { name: 'Open Chromium for Kalibrr' }).click();
  await seen(page, 'Chromium opened.');
  await seen(page, 'Browser window: Open');
  expect(errors).toEqual([]);
});

test('the run console uses the saved defaults, but keeps typed values', async () => {
  const { page, errors } = await setUp();
  const saveDefaults = async (jobs: string, steps: string) => {
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByLabel('Default max jobs').fill(jobs);
    await page.getByLabel('Default max steps per job').fill(steps);
    await page.getByRole('button', { name: 'Save settings' }).click();
    await seen(page, 'Settings saved.');
    await page.getByRole('link', { name: 'Run console' }).click();
  };
  const maxJobs = page.locator('#max-jobs');
  const maxSteps = page.locator('#max-steps');
  const pick = (mode: string) => page.getByText(mode, { exact: true }).click();

  await page.goto(origin);
  await expect.poll(() => maxSteps.inputValue()).toBe('25');
  // No reload: the run console stays loaded behind the other pages.
  await saveDefaults('7', '30');
  await expect.poll(() => maxSteps.inputValue()).toBe('30');
  expect(await maxJobs.inputValue()).toBe('20');
  await pick('Prepare');
  expect(await maxJobs.inputValue()).toBe('7');

  await page.getByLabel('Goal', { exact: true }).fill('Prepare jobs');
  const [request] = await Promise.all([
    page.waitForRequest(
      (sent) => sent.method() === 'POST' && sent.url().endsWith('/runs'),
    ),
    page.getByRole('button', { name: 'Start run' }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({
    mode: 'prepare',
    max_jobs: 7,
    max_steps_per_job: 30,
  });
  await page.getByRole('button', { name: 'Stop' }).click();
  await seen(page, 'Aborted');

  // A run takes at most 20, the setting allows 25.
  await saveDefaults('25', '30');
  await expect.poll(() => maxJobs.inputValue()).toBe('20');

  await maxJobs.fill('3');
  await saveDefaults('8', '35');
  await expect.poll(() => maxSteps.inputValue()).toBe('35');
  expect(await maxJobs.inputValue()).toBe('3');
  await pick('Search only');
  expect(await maxJobs.inputValue()).toBe('3');
  expect(errors).toEqual([]);
});

test('fits a width of 360 px', async () => {
  const { page } = await setUp();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${origin}/settings`);
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  await page.getByLabel('Default max jobs').waitFor();
  await seen(page, 'Browser and Claude');
  expect(
    await page.evaluate('document.documentElement.scrollWidth - innerWidth'),
  ).toBeLessThanOrEqual(0);
});
