import { closeSync, existsSync, openSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { BrowserState } from '@jobpilot/shared';
import {
  chromium,
  type BrowserContext,
  type Request,
  type Route,
} from 'playwright';
import { AppError } from '../errors.ts';
import { blockReason } from './write-gate.ts';

export const installCommand =
  'pnpm --filter @jobpilot/api exec playwright install chromium';

const closeTimeoutMs = 5000;

export const isChromiumInstalled = () => existsSync(chromium.executablePath());

/** Owns the one visible Chromium window and its saved profile. */
export class BrowserManager {
  #profileDir: string;
  #launch: typeof chromium.launchPersistentContext;
  #context: Promise<BrowserContext> | undefined;
  /** Closed until the user opens the browser to sign in. */
  #writeGate: 'closed' | 'open' = 'closed';
  #agentOrigin: string | undefined;
  /** Called for each request the write gate stops. */
  onBlocked: ((method: string, url: string) => void) | undefined;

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

  /** Opens a tab for the user, who may sign in: this opens the write gate. */
  open() {
    this.#writeGate = 'open';
    return this.#openTab();
  }

  /** Closes the write gate and keeps every tab on the portal's origin. */
  guardAgent(origin: string) {
    this.#writeGate = 'closed';
    this.#agentOrigin = origin;
  }

  /** Opens a tab for the agent, behind the write gate. */
  openForAgent(origin: string) {
    this.guardAgent(origin);
    return this.#openTab();
  }

  async #openTab() {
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
    if (!context) return;
    // Closing during a page load hangs while a route is set. Offline first,
    // so nothing gets out once the write gate is gone.
    await context.setOffline(true).catch(() => undefined);
    await context
      .unrouteAll({ behavior: 'ignoreErrors' })
      .catch(() => undefined);
    // Chromium sometimes saves its profile but never exits. Playwright then
    // ends the process when the API exits.
    await Promise.race([context.close(), sleep(closeTimeoutMs)]);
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
      // Requests from service workers would bypass the write gate.
      serviceWorkers: 'block',
      // server.ts closes the browser on these signals.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    context.on('close', () => (this.#context = undefined));
    await context.route('**/*', (route) => this.#checkRequest(route));
    context.on('page', (page) => {
      if (this.#writeGate === 'open') return;
      // The agent works in one tab, so a page cannot open another.
      void page
        .opener()
        .then((opener) => opener && page.close())
        .catch(() => undefined);
    });
    return context;
  }

  #checkRequest(route: Route) {
    const request = route.request();
    if (this.#writeGate === 'open') return route.fallback();
    const reason = blockReason(
      request.method(),
      request.url(),
      isPageLoad(request),
      this.#agentOrigin,
    );
    if (!reason) return route.fallback();
    const aborted = route.abort('blockedbyclient');
    this.onBlocked?.(request.method(), request.url());
    return aborted;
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

function isPageLoad(request: Request) {
  if (!request.isNavigationRequest()) return false;
  try {
    return request.frame().parentFrame() === null;
  } catch {
    // The frame does not exist yet while a new tab loads its first page.
    return true;
  }
}
