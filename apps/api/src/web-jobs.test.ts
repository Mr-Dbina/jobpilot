import type { ClaudeStatus, JobKit } from '@jobpilot/shared';
import { expect, test, vi } from 'vitest';
import { applications } from './db/schema.ts';
import { origin, seen, setUp, startWeb } from './web-setup.ts';

vi.setConfig({ testTimeout: 60_000 });
startWeb();

const markup = '<img src=x onerror="document.title=1">';
const kit: JobKit = {
  required_skills: ['React'],
  fit_score: 72,
  fit_reason: `Good match. ${markup}`,
  mismatches: ['Asks for 2 years of experience'],
  missing_skills: [],
  cover_note: 'I build small web apps.\nI want to learn.',
  answers: [{ question: 'Why this job?', answer: 'It uses React.' }],
};
const status = () =>
  Promise.resolve<ClaudeStatus>({
    status: 'ok',
    version: '2.1.358',
    message: null,
    isolation: 'isolated',
  });
const claude = () => ({
  status,
  checkIsolation: status,
  nextStep: () => Promise.resolve(kit),
});
const opening = {
  id: 7,
  title: `Software Intern ${markup}`,
  absolute_url: 'https://job-boards.greenhouse.io/mayon/jobs/7',
  company_name: 'Mayon Labs',
  location: { name: 'Remote, Philippines' },
  content: `React\n${markup.replaceAll('<', '&amp;lt;')}`,
};

test('a pasted job is saved and drafted, and its texts can be copied', async () => {
  const { page, db, site, errors } = await setUp(claude);
  await page
    .context()
    .grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.goto(`${origin}/jobs`);
  const form = page.getByRole('region', { name: 'Add real job' });
  await form
    .getByLabel('Job link')
    .fill('https://ph.jobstreet.com/job/1?ref=mail');
  expect(await form.getByLabel('Portal').inputValue()).toBe('jobstreet');
  await form.getByLabel('Job title').fill('Junior Developer');
  await form.getByLabel('Company').fill('Mayon Labs');
  await form.getByLabel('Location').fill('Makati');
  await form.getByLabel('Job description').fill(`React\n\n${markup}`);
  await form.getByRole('button', { name: 'Save and draft' }).click();

  const panel = page.getByRole('dialog');
  await panel.getByText('Fit 72 of 100.').waitFor();
  await panel.getByRole('button', { name: 'Copy cover note' }).click();
  await panel.getByRole('button', { name: 'Copied cover note' }).waitFor();
  const copied = await page.evaluate<string>('navigator.clipboard.readText()');
  expect(copied.replaceAll('\r\n', '\n')).toBe(
    `${kit.cover_note}\n\nDemo Applicant`,
  );
  await panel.getByRole('button', { name: 'Copy answer to' }).click();
  await panel.getByRole('button', { name: 'Copied answer to' }).waitFor();

  await panel.getByLabel('Status').selectOption('Preparing');
  await panel.getByLabel('Follow up on').fill('2027-01-15');
  await panel.getByRole('button', { name: 'Save' }).click();
  await seen(page, 'Changes saved.');
  expect(await page.locator('main img, dialog img').count()).toBe(0);

  await page.getByRole('link', { name: 'Applications' }).click();
  await seen(page, 'Follow up Jan 15, 2027');
  // Nothing was typed, so closing asks nothing and changes nothing.
  await page.getByRole('button', { name: 'Junior Developer' }).click();
  await panel.getByText('Fit 72 of 100.').waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });

  expect(db.select().from(applications).all()).toMatchObject([
    { portal: 'jobstreet', status: 'preparing', isManual: true },
  ]);
  expect(site.writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('watches a company, syncs, filters and saves an opening', async () => {
  const { page, errors } = await setUp(claude, () =>
    Promise.resolve({ jobs: [opening] }),
  );
  await page.goto(`${origin}/jobs`);
  await page.getByLabel('Company name on the board').fill('mayon');
  await page.getByRole('button', { name: 'Add company' }).click();
  await seen(page, 'not synced yet');
  await page.getByRole('button', { name: 'Sync jobs' }).click();
  await seen(page, 'Synced: 1 new, 0 known, 0 closed.');
  await seen(page, opening.title);
  await seen(page, 'Your skills in this post: React');
  const link = page.getByRole('link', { name: 'Open listing' });
  expect(await link.getAttribute('href')).toBe(opening.absolute_url);
  expect(await link.getAttribute('target')).toBe('_blank');

  await page.getByLabel('Junior').check();
  await seen(page, '0 of 1 openings match');
  await page.getByLabel('Junior').uncheck();
  await page.getByLabel('Philippines').check();
  await seen(page, '1 of 1 openings match');
  await page.getByText('Description', { exact: true }).click();
  await seen(page, markup);
  expect(await page.locator('main img').count()).toBe(0);

  await page.getByRole('button', { name: 'Save Software Intern' }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('button', { name: 'Draft with Claude' }).waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Saved Software Intern' }).waitFor();
  expect(errors).toEqual([]);
});

test.each([360, 1024])('fits a width of %i px', async (width) => {
  const long = { ...opening, title: 'x'.repeat(200) };
  const { page } = await setUp(claude, () => Promise.resolve({ jobs: [long] }));
  await page.setViewportSize({ width, height: 800 });
  await page.goto(`${origin}/jobs`);
  await page.getByLabel('Company name on the board').fill('mayon');
  await page.getByRole('button', { name: 'Add company' }).click();
  await seen(page, 'not synced yet');
  await page.getByRole('button', { name: 'Sync jobs' }).click();
  await seen(page, long.title);
  expect(
    await page.evaluate('document.documentElement.scrollWidth - innerWidth'),
  ).toBeLessThanOrEqual(0);
});
