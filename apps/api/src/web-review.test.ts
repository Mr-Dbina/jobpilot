import type { Page } from 'playwright';
import { expect, test, vi } from 'vitest';
import { applications } from './db/schema.ts';
import { jobs } from './portals/test-portal.ts';
import { fakeClaude, goodPicks } from './routes/review-setup.ts';
import { origin, seen, setUp, startWeb } from './web-setup.ts';

vi.setConfig({ testTimeout: 60_000 });
startWeb();

async function startPrepare(page: Page) {
  await page.goto(origin);
  await page.getByText('Prepare', { exact: true }).click();
  await page.getByRole('button', { name: 'Prepare 3 junior' }).click();
  await page.getByRole('button', { name: 'Start run' }).click();
}

test('prepare, review, approve and skip from the web app', async () => {
  const { page, site, db, errors } = await setUp((site) =>
    fakeClaude([9, 10], goodPicks, {}, site),
  );
  await startPrepare(page);
  await seen(page, '2 of 10');
  await seen(page, 'Completed');
  expect(site.writes).toEqual([]);

  await page.getByRole('link', { name: 'Review the filled forms' }).click();
  const queue = page.getByRole('list', { name: 'Applications to review' });
  expect(await queue.getByRole('button').count()).toBe(2);
  await queue.getByRole('button', { name: jobs[8].title }).click();
  await seen(page, 'Profile: Email');
  await seen(page, 'No saved answer');
  const image = page.getByRole('img', { name: `for ${jobs[8].title}` });
  await image.waitFor();
  expect(
    await image.evaluate((node) => (node as HTMLImageElement).naturalWidth),
  ).toBeGreaterThan(100);

  await page.getByRole('button', { name: 'Focus browser' }).click();
  await seen(page, 'Shown in the Chromium window');
  expect(site.writes).toEqual([]);

  await page.getByRole('button', { name: 'Approve & submit' }).dblclick();
  await seen(page, `Submitted and marked as applied: ${jobs[8].title}`);
  expect(site.writes).toEqual(['POST /jobs/9/apply']);

  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await seen(page, 'Nothing to review');
  expect(
    db
      .select()
      .from(applications)
      .all()
      .map((row) => row.status),
  ).toEqual(['applied', 'skipped']);
  expect(site.writes).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('a failed submission shows why, and a lost form can be filled again', async () => {
  const { page, site, app, startApi } = await setUp((site) =>
    fakeClaude([9], goodPicks, {}, site),
  );
  await startPrepare(page);
  await seen(page, 'Completed');
  await page.getByRole('link', { name: 'Review the filled forms' }).click();
  site.state.refusal = 'This job is closed.';
  await page.getByRole('button', { name: 'Approve & submit' }).click();
  await seen(page, 'This job is closed.');
  await page.reload();
  await seen(page, 'This job is closed.');

  await app.close();
  await startApi();
  await page.reload();
  await seen(page, 'The filled form was lost when JobPilot closed.');
  site.state.refusal = undefined;
  await page.getByRole('button', { name: 'Fill again' }).click();
  await seen(page, 'Filled in again.');
  await page.getByRole('button', { name: 'Approve & submit' }).click();
  await seen(page, 'Submitted and marked as applied');
  expect(site.received).toHaveLength(1);
});

test('a waiting run notifies the user and resumes from any page', async () => {
  let walls = 1;
  const { page, site } = await setUp((site) =>
    fakeClaude(
      [9, 9],
      goodPicks,
      {
        onJob: () => {
          if (walls-- > 0) site.state.wall = '/login';
        },
      },
      site,
    ),
  );
  // Headless Chromium shows no notifications, so this records them.
  await page.addInitScript(() => {
    const shown: string[] = [];
    Object.assign(window, {
      shown,
      Notification: class {
        static permission = 'default';
        static requestPermission() {
          this.permission = 'granted';
          return Promise.resolve('granted');
        }
        constructor(_title: string, { body }: { body: string }) {
          shown.push(body);
        }
      },
    });
  });
  const shown = () =>
    page.evaluate(() => (window as unknown as { shown: string[] }).shown);
  await page.goto(origin);
  await page.getByRole('button', { name: 'Turn on notifications' }).click();
  await page.getByText('Prepare', { exact: true }).click();
  await page.getByLabel('Goal', { exact: true }).fill('Prepare 1 application');
  await page.getByRole('button', { name: 'Start run' }).click();
  await seen(page, 'The portal asks you to sign in.');
  await vi.waitFor(async () =>
    expect(await shown()).toEqual([
      'The run waits for you. The portal asks you to sign in.',
    ]),
  );
  expect(await page.title()).toBe('[ACTION] Run console · JobPilot PH');
  await page.getByRole('button', { name: 'Open the browser' }).click();

  await page.getByRole('link', { name: 'Review', exact: true }).click();
  await seen(page, 'The run waits for you.');
  site.state.wall = undefined;
  await page.getByRole('button', { name: 'resume', exact: true }).click();
  await page.getByRole('button', { name: 'Approve & submit' }).waitFor();
  await vi.waitFor(async () =>
    expect((await shown()).at(-1)).toContain('1 filled form is ready'),
  );
});
