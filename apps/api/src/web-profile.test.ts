import { expect, test, vi } from 'vitest';
import { candidateProfile, qaSnippets } from './db/schema.ts';
import { origin, seen, setUp, startWeb } from './web-setup.ts';

vi.setConfig({ testTimeout: 60_000 });
startWeb();

test('edits the profile, uploads a CV and manages Q&A snippets', async () => {
  const { page, db, errors } = await setUp();
  await page.goto(origin);
  await page.getByRole('link', { name: 'Profile' }).click();
  await page
    .getByRole('heading', { name: 'Profile', exact: true })
    .waitFor();

  expect(await page.getByLabel('Full name').inputValue()).toBe(
    'Demo Applicant',
  );
  await page.getByLabel('Full name').fill('Test Applicant');
  await page.getByLabel('Email').fill('test@example.com');
  await page.getByLabel('Phone').fill('0917 000 0000');
  await page.getByLabel('Location').fill('Manila');
  await page.getByLabel('OJT hours needed').fill('520');
  await page.getByLabel('Preferred setup').fill('Hybrid');
  await page.getByLabel('Summary').fill('CS student looking for OJT.');
  await page.getByLabel('Skills, one per line').fill('TypeScript\nReact\nSQL');
  await page
    .getByLabel('Links, one per line')
    .fill('https://example.com/me');
  await page.getByLabel('CV text').fill('My CV text');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await seen(page, 'Profile saved.');

  await page.reload();
  await page.getByLabel('Full name').waitFor();
  expect(await page.getByLabel('Full name').inputValue()).toBe(
    'Test Applicant',
  );
  expect(await page.getByLabel('Email').inputValue()).toBe('test@example.com');
  expect(await page.getByLabel('Phone').inputValue()).toBe('0917 000 0000');
  expect(await page.getByLabel('Location').inputValue()).toBe('Manila');
  expect(await page.getByLabel('OJT hours needed').inputValue()).toBe('520');
  expect(await page.getByLabel('Preferred setup').inputValue()).toBe('Hybrid');
  expect(await page.getByLabel('Summary').inputValue()).toBe(
    'CS student looking for OJT.',
  );
  expect(await page.getByLabel('Skills, one per line').inputValue()).toBe(
    'TypeScript\nReact\nSQL',
  );
  expect(await page.getByLabel('Links, one per line').inputValue()).toBe(
    'https://example.com/me',
  );
  expect(await page.getByLabel('CV text').inputValue()).toBe('My CV text');
  expect(db.select().from(candidateProfile).get()).toMatchObject({
    fullName: 'Test Applicant',
    skillsJson: JSON.stringify(['TypeScript', 'React', 'SQL']),
    linksJson: JSON.stringify(['https://example.com/me']),
  });

  const pdf = Buffer.from('%PDF-1.7\nfake body');
  await page.getByLabel('CV file').setInputFiles({
    name: 'My CV.pdf',
    mimeType: 'application/pdf',
    buffer: pdf,
  });
  await page.getByRole('button', { name: 'Upload CV' }).click();
  await seen(page, 'CV uploaded.');
  await seen(page, 'My CV.pdf');
  const view = page.getByRole('link', { name: /View CV/ });
  await view.waitFor();
  expect(await view.getAttribute('href')).toMatch(/^blob:/);

  await page.getByLabel('Question pattern').fill('Days available?');
  await page.getByLabel('Answer', { exact: true }).fill('Weekdays');
  await page.getByRole('button', { name: 'Add answer' }).click();
  await seen(page, 'Answer added.');
  await seen(page, 'Days available?');

  await page.getByRole('button', { name: 'Edit Days available?' }).click();
  await page.getByLabel('Question pattern').fill('Start date?');
  await page.getByLabel('Answer', { exact: true }).fill('Next week');
  await page.getByRole('button', { name: 'Save answer' }).click();
  await seen(page, 'Answer saved.');
  await seen(page, 'Next week');

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete Start date?' }).click();
  await seen(page, 'Answer deleted.');
  expect(
    db
      .select()
      .from(qaSnippets)
      .all()
      .map((row) => row.questionPattern),
  ).not.toContain('Start date?');
  expect(errors).toEqual([]);
});

test('fits a width of 360 px', async () => {
  const { page } = await setUp();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`${origin}/profile`);
  await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor();
  await seen(page, 'Demo Applicant CV.pdf');
  expect(
    await page.evaluate('document.documentElement.scrollWidth - innerWidth'),
  ).toBeLessThanOrEqual(0);
});
