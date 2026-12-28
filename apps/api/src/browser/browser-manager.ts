import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { BrowserState } from '@jobpilot/shared';
import {
  chromium,
  type BrowserContext,
  type Page,
  type Request,
  type Route,
} from 'playwright';
import { AppError } from '../errors.ts';
import { blockReason } from './write-gate.ts';

export const installCommand =
  'pnpm --filter @jobpilot/api exec playwright install chromium';

const closeTimeoutMs = 5000;
/** How long a click may take to send the form, and the portal to answer. */
const sendTimeoutMs = 5000;
const answerTimeoutMs = 30_000;

// WebSockets never pass through request routing, and Playwright's own hook
// misses the ones a worker opens. They alone use the "socks" entry, which
// leads nowhere. Everything else connects directly.
const noWebSockets = [
  '--proxy-server=http=direct://;https=direct://;socks=socks5://127.0.0.1:9',
  '--proxy-bypass-list=<-loopback>',
];

export type FormTarget = { method: string; url: string };
export type PortalAnswer = {
  /** False when the approved request never left the browser. */
  sent: boolean;
  /** null when no answer arrived. */
  status: number | null;
  /** Where the portal wanted to go next. Never followed. */
  location: string | null;
  body: string;
};
type Approval = { page: Page; target: FormTarget };
type Submission = Approval & {
  sent: () => void;
  answered: (answer: PortalAnswer) => void;
  isSent: boolean;
};

export const isChromiumInstalled = () => existsSync(chromium.executablePath());

/** Owns the one visible Chromium window and its saved profile. */
export class BrowserManager {
  #profileDir: string;
  #launch: typeof chromium.launchPersistentContext;
  #context: Promise<BrowserContext> | undefined;
  /** Closed until the user opens the browser to sign in. */
  #writeGate: 'closed' | 'open' = 'closed';
  #agentOrigin: string | undefined;
  /**
   * Tabs that hold an application form. They stay behind the gate even while
   * the user signs in elsewhere. A sealed one holds the user's answers, so it
   * sends nothing at all, not even a GET.
   */
  #formTabs = new Map<Page, 'guarded' | 'sealed'>();
  #blockedCalls = new WeakMap<Page, number>();
  #watched = new WeakMap<Page, Promise<void>>();
  #approvals = new Map<string, Approval>();
  #submission: Submission | undefined;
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

  /** Opens another tab, for one application form, always behind the gate. */
  async openFormTab(origin: string) {
    this.#agentOrigin = origin;
    const context = await this.#started();
    const page = await context.newPage();
    this.#formTabs.set(page, 'guarded');
    page.once('close', () => this.#formTabs.delete(page));
    await this.#watch(page);
    return page;
  }

  /** From here on, only an approved submission leaves this tab. */
  seal(page: Page) {
    this.#formTabs.set(page, 'sealed');
  }

  /** How many fetch and XHR calls of this tab the gate has stopped. */
  blockedCalls(page: Page) {
    return this.#blockedCalls.get(page) ?? 0;
  }

  /** Issues the nonce for one submission of this tab to this target. */
  approve(page: Page, target: FormTarget) {
    const nonce = randomUUID();
    this.#approvals.set(nonce, { page, target });
    return nonce;
  }

  /**
   * The only way a write leaves a form tab. `click` presses the submit
   * control. The first request that matches the approved target passes, and
   * the gate is shut again before that request is on its way.
   */
  async submitApproved(
    nonce: string,
    click: () => Promise<void>,
  ): Promise<PortalAnswer> {
    const approval = this.#approvals.get(nonce);
    this.#approvals.delete(nonce);
    if (!approval) {
      throw new AppError(
        409,
        'NONCE_INVALID',
        'This approval was already used. Nothing was sent.',
      );
    }
    if (this.#submission) {
      throw new AppError(
        409,
        'SUBMIT_ACTIVE',
        'Another application is being sent. Try again in a moment.',
      );
    }
    const sent = Promise.withResolvers<void>();
    const answered = Promise.withResolvers<PortalAnswer>();
    const submission: Submission = {
      ...approval,
      isSent: false,
      sent: sent.resolve,
      answered: answered.resolve,
    };
    const noAnswer = () => ({
      sent: submission.isSent,
      status: null,
      location: null,
      body: '',
    });
    this.#submission = submission;
    try {
      // A failed click is told apart by whether the request left.
      await click().catch(() => undefined);
      await Promise.race([sent.promise, sleep(sendTimeoutMs)]);
      if (!submission.isSent) return noAnswer();
      return await Promise.race([
        answered.promise,
        sleep(answerTimeoutMs).then(noAnswer),
      ]);
    } finally {
      this.#submission = undefined;
    }
  }

  async #openTab() {
    const context = await this.#started();
    const blank = context.pages().find((page) => page.url() === 'about:blank');
    const page = blank ?? (await context.newPage());
    await this.#watch(page);
    await page.bringToFront();
    return page;
  }

  async #started() {
    this.#context ??= this.#start();
    let context;
    try {
      context = await this.#context;
    } catch (error) {
      this.#context = undefined;
      throw error;
    }
    return context;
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
      args: noWebSockets,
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
      this.#watch(page).catch(() => undefined);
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
    const page = pageOf(request);
    if (this.#isApproved(request, page)) return route.fallback();
    if (!this.#stops(request, page)) return route.fallback();
    if (page && ['fetch', 'xhr'].includes(request.resourceType())) {
      this.#blockedCalls.set(page, this.blockedCalls(page) + 1);
    }
    // "aborted" keeps the current page on screen. The other code replaces it
    // with an error page, and a filled form would be lost.
    const aborted = route.abort(
      page && this.#formTabs.has(page) ? 'aborted' : 'blockedbyclient',
    );
    this.onBlocked?.(request.method(), request.url());
    return aborted;
  }

  /** True once per submission: the approval is spent before the request goes. */
  #isApproved(request: Request, page: Page | undefined) {
    const submission = this.#submission;
    if (
      !submission ||
      submission.isSent ||
      submission.page !== page ||
      submission.target.method !== request.method() ||
      submission.target.url !== request.url()
    ) {
      return false;
    }
    submission.isSent = true;
    submission.sent();
    return true;
  }

  #stops(request: Request, page: Page | undefined) {
    const formTab = page && this.#formTabs.get(page);
    if (formTab === 'sealed') return true;
    if (!page) {
      // The first load of a new tab. A form tab could use one to get data out.
      return this.#writeGate === 'closed' || this.#formTabs.size > 0;
    }
    if (this.#writeGate === 'open' && !formTab) return false;
    return (
      blockReason(
        request.method(),
        request.url(),
        // Frames too: the redirect check does not see inside a foreign one.
        request.isNavigationRequest(),
        this.#agentOrigin,
      ) !== undefined
    );
  }

  /**
   * Sees every answer before the page does. Playwright's routing covers only
   * the first address of a request, so redirects are checked here.
   */
  #watch(page: Page) {
    const watched = this.#watched.get(page) ?? this.#startWatch(page);
    this.#watched.set(page, watched);
    return watched;
  }

  async #startWatch(page: Page) {
    const session = await page.context().newCDPSession(page);
    session.on('Fetch.requestPaused', (event) => {
      const { requestId, request, responseStatusCode: status = null } = event;
      const header = event.responseHeaders?.find(
        ({ name }) => name.toLowerCase() === 'location',
      )?.value;
      const isRedirect = status !== null && status >= 300 && status < 400;
      const location =
        isRedirect && header && URL.canParse(header, request.url)
          ? new URL(header, request.url).href
          : null;
      const fail = (errorReason: 'Aborted' | 'BlockedByClient') =>
        session
          .send('Fetch.failRequest', { requestId, errorReason })
          .catch(() => undefined);
      const pass = () =>
        session
          .send('Fetch.continueRequest', { requestId })
          .catch(() => undefined);

      const submission = this.#submission;
      if (
        submission?.isSent &&
        // A copy of the request that the gate has just stopped.
        event.responseErrorReason !== 'Aborted' &&
        submission.page === page &&
        submission.target.method === request.method &&
        submission.target.url === request.url
      ) {
        void (async () => {
          const body = isRedirect
            ? ''
            : await session
                .send('Fetch.getResponseBody', { requestId })
                .then(({ body, base64Encoded }) =>
                  base64Encoded ? Buffer.from(body, 'base64').toString() : body,
                )
                .catch(() => '');
          submission.answered({ sent: true, status, location, body });
          // The filled form stays on screen, ready for another try. A 307
          // would send it a second time, so no redirect is followed.
          await (isRedirect || event.resourceType === 'Document'
            ? fail('Aborted')
            : pass());
        })();
        return;
      }

      if (!isRedirect) return void pass();
      const formTab = this.#formTabs.get(page);
      const isChecked = this.#writeGate === 'closed' || formTab !== undefined;
      const isStopped =
        isChecked &&
        (formTab === 'sealed' ||
          !location ||
          blockReason(
            request.method,
            location,
            event.resourceType === 'Document',
            this.#agentOrigin,
          ) !== undefined);
      if (!isStopped) return void pass();
      void fail('BlockedByClient');
      this.onBlocked?.('redirected GET', location ?? request.url);
    });
    await session.send('Fetch.enable', {
      patterns: [{ urlPattern: '*', requestStage: 'Response' }],
    });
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

function pageOf(request: Request) {
  try {
    return request.frame().page();
  } catch {
    // The frame does not exist yet while a new tab loads its first page.
    return undefined;
  }
}
