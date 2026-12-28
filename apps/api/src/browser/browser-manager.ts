import { closeSync, existsSync, openSync } from 'node:fs';
import path from 'node:path';
import type { BrowserState } from '@jobpilot/shared';
import { chromium, type BrowserContext } from 'playwright';
import { AppError } from '../errors.ts';

export const installCommand =
  'pnpm --filter @jobpilot/api exec playwright install chromium';

export const isChromiumInstalled = () => existsSync(chromium.executablePath());

/** Owns the one visible Chromium window and its saved profile. */
export class BrowserManager {
  #profileDir: string;
  #launch: typeof chromium.launchPersistentContext;
  #context: Promise<BrowserContext> | undefined;

  constructor(
    profileDir: string,
    launch: typeof chromium.launchPersistentContext = (folder, options) =>
      chromium.launchPersistentContext(folder, options),
  ) {
    this.#profileDir = profileDir;
    this.#launch = launch;
  }

  state(): BrowserState {
    if (this.#context) return 'open';
    return this.#isLocked() ? 'locked' : 'closed';
  }

  /** Opens a tab, starting the browser first if it is not running. */
  async open() {
    this.#context ??= this.#start();
    let context;
    try {
      context = await this.#context;
    } catch (error) {
      this.#context = undefined;
      throw error;
    }
    const blank = context.pages().find((page) => page.url() === 'about:blank');
    const page = blank ?? (await context.newPage());
    await page.bringToFront();
    return page;
  }

  async close() {
    const context = await this.#context?.catch(() => undefined);
    await context?.close();
  }

  async #start() {
    if (!isChromiumInstalled()) {
      throw new AppError(
        503,
        'CHROMIUM_NOT_INSTALLED',
        `Chromium is not installed. Run: ${installCommand}`,
      );
    }
    // Checked first: a second Chromium would open a window in the running
    // one before it fails.
    if (this.#isLocked()) {
      throw new AppError(
        409,
        'PROFILE_LOCKED',
        'Another program is using the browser profile. Close that Chromium window, then try again.',
      );
    }
    const context = await this.#launch(this.#profileDir, {
      headless: false,
      // Playwright turns the sandbox off by default.
      chromiumSandbox: true,
      viewport: null,
      // server.ts closes the browser on these signals.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    context.on('close', () => (this.#context = undefined));
    return context;
  }

  // shortcut: reads the lock file Chromium uses on Windows only, add SingletonLock before running on macOS or Linux
  #isLocked() {
    try {
      closeSync(openSync(path.join(this.#profileDir, 'lockfile'), 'r+'));
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EBUSY';
    }
  }
}
