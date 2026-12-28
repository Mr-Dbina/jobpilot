import type { Page } from 'playwright';
import { sanitize } from './sanitize.ts';

export type PageView = {
  url: string;
  /** Sanitized, safe to send to Claude. */
  text: string;
  /** Role and name of each element Claude can point at, by ref. */
  elements: Map<string, string>;
};

/** Something only the user can deal with. Never solved or bypassed here. */
export function detectWall(page: Page) {
  return page.evaluate(() => {
    const isVisible = (selector: string) =>
      [...document.querySelectorAll(selector)].some((element) =>
        element.checkVisibility({ visibilityProperty: true }),
      );
    const challenge = [
      '#challenge-form',
      '#challenge-running',
      '.cf-turnstile',
      '.h-captcha',
      '.g-recaptcha:not([data-size="invisible"])',
      'iframe[src*="challenges.cloudflare.com"]',
      'iframe[src*="hcaptcha.com"]',
      'iframe[src*="recaptcha"][src*="/bframe"]',
      'iframe[src*="recaptcha"][src*="/anchor"]:not([src*="size=invisible"])',
      'input[autocomplete="one-time-code"]',
    ].join();
    if (isVisible(challenge) || /^just a moment/i.test(document.title)) {
      return 'captcha_detected';
    }
    return isVisible('input[type="password"]') ? 'login_required' : null;
  });
}

export async function readPage(
  page: Page,
  privateValues: string[],
): Promise<PageView> {
  const url = page.url();
  const passwords = await page
    .locator('input[type="password"]')
    .evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    );
  const cookies = await page.context().cookies(url);
  const snapshot = await page.ariaSnapshot({ mode: 'ai' });
  const secrets = [
    ...privateValues,
    // Short cookie values such as "true" are ordinary words on a page.
    ...cookies.map((cookie) => cookie.value).filter((v) => v.length >= 8),
    // Snapshots show typed passwords.
    ...passwords,
  ];
  const text = sanitize(
    `Title: ${await page.title()}\n${snapshot}`
      // A model never supplies a URL, so it does not need to see any.
      .replace(/^\s*- \/url:.*\n?/gm, '')
      .replaceAll(' [cursor=pointer]', ''),
    secrets,
  );
  const elements = new Map<string, string>();
  for (const [, element, ref] of text.matchAll(
    /^\s*- (\w+(?: "(?:[^"\\\n]|\\.)*")?)[^\n]*?\[ref=((?:f\d+)?e\d+)\]/gm,
  )) {
    if (element && ref) elements.set(ref, element);
  }
  return { url, text, elements };
}
