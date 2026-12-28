import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { expect, test, vi } from 'vitest';
import { origin, startWeb } from './web-setup.ts';

vi.setConfig({ testTimeout: 30_000 });
startWeb();

const root = path.resolve(import.meta.dirname, '../../..');

test('the web server gives out no file outside the web app', async () => {
  const secret = readFileSync(path.join(root, 'docs/BLUEPRINT.md'), 'utf8');
  for (const query of ['', '?raw', '?import&raw', '?url']) {
    const response = await fetch(
      `${origin}/@fs/${root.replaceAll('\\', '/')}/docs/BLUEPRINT.md${query}`,
    );
    expect([query, response.status]).toEqual([query, 403]);
    expect(await response.text()).not.toContain(secret.slice(0, 40));
  }
});

test('other local pages cannot read the web server or put it in a frame', async () => {
  const response = await fetch(origin, {
    headers: { origin: 'http://localhost:9999' },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('access-control-allow-origin')).toBeNull();
  expect(response.headers.get('content-security-policy')).toBe(
    "frame-ancestors 'none'",
  );

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://localhost:9999/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<iframe src="${origin}"></iframe>`,
      }),
    );
    await page.goto('http://localhost:9999/');
    await vi.waitFor(() =>
      expect(page.frames()[1]?.url()).toBe('chrome-error://chromewebdata/'),
    );
  } finally {
    await browser.close();
  }
});
