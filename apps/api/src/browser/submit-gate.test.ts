import { expect, test, vi } from 'vitest';
import { tempDataDir } from '../db/test-database.ts';
import { testBrowser } from '../test-app.ts';
import { hostileSite } from './hostile-site.ts';

vi.setConfig({ testTimeout: 30_000 });

async function sealedForm() {
  const site = await hostileSite();
  const browser = testBrowser(tempDataDir(), site.origin);
  const page = await browser.openFormTab(site.origin);
  await page.goto(site.origin);
  browser.seal(page);
  site.received.length = 0;
  const target = { method: 'POST', url: `${site.origin}/send` };
  return { site, browser, page, target };
}

test('an approval sends one request, once', async () => {
  const { site, browser, page, target } = await sealedForm();
  const nonce = browser.approve(page, target);
  const answer = await browser.submitApproved(nonce, async () => {
    await page.evaluate(async () => {
      const send = () => fetch('/send', { method: 'POST' }).catch(() => null);
      await Promise.all([send(), send(), send()]);
      document.querySelector('form')!.submit();
    });
  });
  expect(answer).toMatchObject({ sent: true, status: 200 });
  await page.waitForTimeout(300);
  expect(site.received).toEqual(['POST /send']);

  await expect(
    browser.submitApproved(nonce, () => page.click('button')),
  ).rejects.toMatchObject({ code: 'NONCE_INVALID' });
  await page.evaluate(() => document.querySelector('form')!.submit());
  await page.waitForTimeout(300);
  expect(site.received).toEqual(['POST /send']);
});

test.each([
  ['another address', '/other', 'post'],
  ['another method', '/send', 'get'],
])(
  'an approval does not cover %s',
  async (_name, action, method) => {
    const { site, browser, page, target } = await sealedForm();
    const nonce = browser.approve(page, target);
    await page.evaluate(
      ([action, method]) => {
        const form = document.querySelector('form')!;
        form.action = action;
        form.method = method;
      },
      [action, method],
    );
    const answer = await browser.submitApproved(nonce, () =>
      page.click('button'),
    );
    expect(answer.sent).toBe(false);
    expect(site.received).toEqual([]);
  },
  15_000,
);

test('an approval does not cover another tab', async () => {
  const { site, browser, page, target } = await sealedForm();
  const other = await browser.openFormTab(site.origin);
  await other.goto(site.origin);
  browser.seal(other);
  site.received.length = 0;
  const nonce = browser.approve(page, target);
  const answer = await browser.submitApproved(nonce, () =>
    other.click('button'),
  );
  expect(answer.sent).toBe(false);
  expect(site.received).toEqual([]);
});

test('a 307 answer does not send the form again', async () => {
  const { site, browser, page } = await sealedForm();
  const other = await hostileSite();
  const url = `${site.origin}/to?${encodeURIComponent(`307 ${other.origin}/copy`)}`;
  await page.evaluate((link) => {
    document.querySelector('form')!.action = link;
  }, url);
  const nonce = browser.approve(page, { method: 'POST', url });
  const answer = await browser.submitApproved(nonce, () =>
    page.click('button'),
  );
  expect(answer).toMatchObject({
    sent: true,
    status: 307,
    location: `${other.origin}/copy`,
  });
  await page.waitForTimeout(300);
  expect(site.received).toHaveLength(1);
  expect(other.received).toEqual([]);
  expect(await page.title()).toBe('Page');
});
