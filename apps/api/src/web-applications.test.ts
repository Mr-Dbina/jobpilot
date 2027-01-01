import { readFile } from 'node:fs/promises';
import { expect, test, vi } from 'vitest';
import { origin, seen, seed, setUp, startWeb } from './web-setup.ts';

vi.setConfig({ testTimeout: 60_000 });
startWeb();

test('exports the filtered applications as a CSV download and revokes the blob URL', async () => {
  const { page, db, errors } = await setUp();
  await page.addInitScript(`
    window.__revoked = [];
    const original = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => {
      window.__revoked.push(url);
      original(url);
    };
  `);
  seed(db, {
    company: 'Acme, Inc',
    jobTitle: '=Intern',
    status: 'applied',
    notes: 'first\nsecond',
  });
  seed(db, {
    company: 'Other Co',
    jobTitle: 'Found role',
    status: 'found',
  });
  await page.goto(`${origin}/applications`);
  await page
    .getByRole('heading', { name: 'Applications', exact: true })
    .waitFor();
  await seen(page, '2 rows');

  await page.getByLabel('Status').selectOption('applied');
  await seen(page, '1 row match');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('jobpilot-applications.csv');
  const file = await download.path();
  const csv = await readFile(file, 'utf8');
  expect(csv).toContain(',applied,"Acme, Inc",\'=Intern');
  expect(csv).toContain('"first\nsecond"');
  expect(csv).not.toContain('Other Co');

  await page.getByRole('link', { name: 'Profile' }).click();
  await page
    .getByRole('heading', { name: 'Profile', exact: true })
    .waitFor();
  expect(
    await page.evaluate('window.__revoked.length'),
  ).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
