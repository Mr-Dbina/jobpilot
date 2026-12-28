import { expect, test, vi } from 'vitest';
import { applications } from './db/schema.ts';
import { first, origin, seed, seen, setUp, startWeb } from './web-setup.ts';

vi.setConfig({ testTimeout: 60_000 });
startWeb();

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

  await page.getByRole('searchbox').fill('tala');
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
  seed(db, {
    jobTitle: `Intern ${'x'.repeat(200)}`,
    status: 'needs_review',
    formTarget: `POST https://jobs.test/${'x'.repeat(200)}`,
    filledFieldsJson: JSON.stringify([
      {
        index: 0,
        label: 'y'.repeat(200),
        kind: 'text',
        value: 'z'.repeat(200),
        required: true,
        source: null,
        flag: 'changed_by_page',
      },
    ]),
  });
  await page.setViewportSize({ width, height: 800 });
  const texts = {
    '/': 'No runs yet.',
    '/applications': /1 row/,
    '/review': 'Approve & submit',
  };
  for (const [route, text] of Object.entries(texts)) {
    await page.goto(origin + route);
    await seen(page, text);
    const overflow = await page.evaluate(
      'Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll("main table, main button")].map((e) => e.getBoundingClientRect().right)) - innerWidth',
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
