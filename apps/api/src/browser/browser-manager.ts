import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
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
import {
  splitContextProxies,
  startFormProxy,
  type FormProxy,
} from './form-proxy.ts';
import { startHttpsTunnel } from './https-tunnel.ts';
import { blockReason } from './write-gate.ts';

export const installCommand =
  'pnpm --filter @jobpilot/api exec playwright install chromium';

const closeTimeoutMs = 5000;
/** How long the gate gets to refuse what a closing page has already sent. */
const drainMs = 500;
/** How long a click may take to send the form, and the portal to answer. */
const sendTimeoutMs = 5000;
const answerTimeoutMs = 30_000;

/** Nothing listens here. WebSockets are sent to it. */
const deadProxy = 'socks5://127.0.0.1:9';

// These send requests that never pass through request routing.
const chromiumArgs = (tunnelPort: number) => [
  // WebSockets alone use the "socks" entry, which leads nowhere. Playwright's
  // own hook misses the ones a worker opens. The tunnel stops WebTransport.
  `--proxy-server=http=direct://;https=http://127.0.0.1:${tunnelPort};socks=${deadProxy}`,
  '--proxy-bypass-list=<-loopback>',
  '--disable-blink-features=SharedWorker,FetchLaterAPI,FedCm',
];

/**
 * For pages behind the gate: no downloads, whose requests are not routed, and
 * no pop-up windows.
 */
const guardedPolicy =
  'sandbox allow-forms allow-modals allow-same-origin allow-scripts';

/** Runs in every frame, before the scripts of the page. */
function guardPage() {
  // WebRTC is not routed, and Chromium has no switch that stops all of it.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    Reflect.deleteProperty(window, name);
  }
  // Requests that a page sends while its tab closes are not routed. The page
  // cannot replace what is read here.
  const stop = Function.prototype.call.bind(
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the event as "this"
    Event.prototype.stopImmediatePropagation,
  ) as (event: Event) => void;
  for (const type of [
    'visibilitychange',
    'beforeunload',
    'pagehide',
    'unload',
  ]) {
    window.addEventListener(type, (event) => stop(event), true);
  }
  // So a page must not close its own tab. Sign-in pop-ups still may.
  const close = window.close.bind(window);
  const isPopup = window.opener !== null;
  window.close = () => {
    if (isPopup) close();
  };
}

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
  /** Each form tab's own way to the network. */
  #proxies = new WeakMap<Page, FormProxy>();
  /** Tabs that have started to close. Nothing they ask for passes any more. */
  #closing = new WeakSet<Page>();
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

  /** Opens an isolated tab for one application form, always behind the gate. */
  async openFormTab(origin: string, url = origin) {
    this.#agentOrigin = origin;
    const context = await this.#started();
    const browser = context.browser();
    if (!browser) {
      throw new Error('The browser cannot open an isolated form tab.');
    }
    const proxy = await startFormProxy();
    const formContext = await browser
      .newContext({
        serviceWorkers: 'block',
        viewport: null,
        proxy: { server: `http://127.0.0.1:${proxy.port}` },
      })
      .catch((error: unknown) => {
        proxy.close();
        throw error;
      });
    formContext.once('close', proxy.close);
    try {
      await formContext.route('**/*', (route) => this.#checkRequest(route));
      await formContext.addInitScript(guardPage);
      this.#watchPages(formContext, true);
      const cookies = await context.cookies(url);
      if (cookies.length > 0) await formContext.addCookies(cookies);
      const page = await formContext.newPage();
      this.#formTabs.set(page, 'guarded');
      this.#proxies.set(page, proxy);
      // Only now: a request can still arrive after the page has closed.
      formContext.once('close', () => this.#formTabs.delete(page));
      page.once('close', () => {
        this.#startClosing(page);
        void this.#closeFormContext(formContext);
      });
      await this.#watch(page);
      return page;
    } catch (error) {
      await formContext.close().catch(() => undefined);
      throw error;
    }
  }

  /** From here on, only an approved submission leaves this tab. */
  seal(page: Page) {
    this.#formTabs.set(page, 'sealed');
    this.#proxies.get(page)?.cut();
  }

  /** From here on, nothing that the tab asks for passes. */
  #startClosing(page: Page) {
    this.#closing.add(page);
    this.#proxies.get(page)?.cut();
  }

  /** Closes a tab, and sends nothing that its page still wanted to send. */
  async closeTab(page: Page) {
    this.#startClosing(page);
    const formContext = this.#formTabs.has(page) ? page.context() : undefined;
    await this.#silence(page);
    if (formContext) await this.#closeFormContext(formContext);
    else await page.close().catch(() => undefined);
  }

  /** Offline first, and never the page alone: that lets its requests go. */
  async #closeFormContext(formContext: BrowserContext) {
    await formContext.setOffline(true).catch(() => undefined);
    await Promise.race([formContext.close(), sleep(closeTimeoutMs)]).catch(
      () => undefined,
    );
  }

  /**
   * Chromium lets waiting requests go when a tab closes. So the scripts of the
   * page stop first, its last requests are refused as usual, and then the page
   * is unloaded: its scripts would start again when the tab closes.
   */
  async #silence(page: Page) {
    const stopScripts = async () => {
      const session = await page.context().newCDPSession(page);
      // Refused inside Chromium, so a flood of requests does not pile up here.
      await session.send('Network.enable');
      await session.send('Network.setBlockedURLs', { urls: ['*'] });
      await session.send('Emulation.setScriptExecutionDisabled', {
        value: true,
      });
      await sleep(drainMs);
    };
    // A page that hangs must not keep the tab open.
    await Promise.race([stopScripts(), sleep(closeTimeoutMs)]).catch(
      () => undefined,
    );
    // Unloading lets a waiting request go. A form's context closes at once.
    if (this.#formTabs.has(page)) return;
    await page
      .goto('about:blank', { timeout: closeTimeoutMs })
      .catch(() => undefined);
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
      // Over HTTPS the approval opened a tunnel. A sealed tab keeps none.
      if (this.#formTabs.get(approval.page) === 'sealed') {
        this.#proxies.get(approval.page)?.cut();
      }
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
    for (const page of this.#formTabs.keys()) this.#startClosing(page);
    const context = await this.#context?.catch(() => undefined);
    if (!context) return;
    const formContexts = new Set(
      [...this.#formTabs.keys()].map((page) => page.context()),
    );
    const pages = [
      ...context.pages(),
      ...[...formContexts].flatMap((form) => form.pages()),
    ];
    for (const page of pages) this.#startClosing(page);
    await Promise.all(pages.map((page) => this.#silence(page)));
    for (const form of formContexts) {
      await form.setOffline(true).catch(() => undefined);
      await form
        .unrouteAll({ behavior: 'ignoreErrors' })
        .catch(() => undefined);
      await Promise.race([form.close(), sleep(closeTimeoutMs)]);
    }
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
    this.#turnOffPreloading();
    const tunnel = await startHttpsTunnel();
    const context = await this.#launch(this.#profileDir, {
      headless: false,
      // Playwright turns the sandbox off by default.
      chromiumSandbox: true,
      viewport: null,
      args: chromiumArgs(tunnel.port),
      // Requests from service workers would bypass the write gate.
      serviceWorkers: 'block',
      // server.ts closes the browser on these signals.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    }).catch((error: unknown) => {
      tunnel.close();
      throw error;
    });
    context.on('close', () => {
      this.#context = undefined;
      for (const page of [...this.#formTabs.keys()]) {
        void page
          .context()
          .close()
          .catch(() => undefined);
      }
      this.#formTabs.clear();
      tunnel.close();
    });
    const browser = context.browser();
    if (browser) splitContextProxies(browser, deadProxy);
    await context.route('**/*', (route) => this.#checkRequest(route));
    await context.addInitScript(guardPage);
    this.#watchPages(context, false);
    return context;
  }

  /** Watches every page of a context, and closes pop-ups when asked to. */
  #watchPages(context: BrowserContext, closePopups: boolean) {
    context.on('page', (page) => {
      this.#watch(page).catch(() => undefined);
      if (!closePopups && this.#writeGate === 'open') return;
      // The agent works in one tab, so a page cannot open another.
      void page
        .opener()
        .then((opener) => opener && this.closeTab(page))
        .catch(() => undefined);
    });
  }

  #checkRequest(route: Route) {
    const request = route.request();
    const page = pageOf(request);
    const isClosing = page !== undefined && this.#closing.has(page);
    if (
      (!isClosing && this.#isApproved(request, page)) ||
      !this.#stops(request, page)
    ) {
      if (page) this.#proxies.get(page)?.allow(request.method(), request.url());
      return route.fallback();
    }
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
    if (page && this.#closing.has(page)) return true;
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
      /** Chromium ignores a policy that is added to a passed answer. */
      const passGuarded = async (responseCode: number) => {
        try {
          const { body, base64Encoded } = await session.send(
            'Fetch.getResponseBody',
            { requestId },
          );
          await session.send('Fetch.fulfillRequest', {
            requestId,
            responseCode,
            responseHeaders: [
              ...(event.responseHeaders ?? []),
              { name: 'content-security-policy', value: guardedPolicy },
            ],
            body: base64Encoded ? body : Buffer.from(body).toString('base64'),
          });
        } catch {
          await fail('BlockedByClient');
        }
      };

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

      const formTab = this.#formTabs.get(page);
      const isChecked = this.#writeGate === 'closed' || formTab !== undefined;
      if (!isRedirect) {
        const isPage = status !== null && event.resourceType === 'Document';
        return void (isChecked && isPage ? passGuarded(status) : pass());
      }
      const isStopped =
        isChecked &&
        (this.#closing.has(page) ||
          formTab === 'sealed' ||
          !location ||
          blockReason(
            request.method,
            location,
            event.resourceType === 'Document',
            this.#agentOrigin,
          ) !== undefined);
      if (!isStopped) {
        // The next hop is not routed, so the proxy hears of it here.
        if (location) this.#proxies.get(page)?.allow(request.method, location);
        return void pass();
      }
      void fail('BlockedByClient');
      this.onBlocked?.('redirected GET', location ?? request.url);
    });
    await session.send('Fetch.enable', {
      patterns: [{ urlPattern: '*', requestStage: 'Response' }],
    });
  }

  /**
   * Chromium looks up and connects to addresses that a page only hints at,
   * and loads pages ahead. None of that is routed. Only this setting stops it.
   */
  #turnOffPreloading() {
    const file = path.join(this.#profileDir, 'Default', 'Preferences');
    let settings: Record<string, unknown> = {};
    try {
      settings = JSON.parse(readFileSync(file, 'utf8')) as typeof settings;
    } catch (error) {
      // A new profile has no file. Chromium replaces a damaged one itself.
      const isMissing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      if (!isMissing && !(error instanceof SyntaxError)) throw error;
    }
    settings.net = {
      ...(settings.net as object | undefined),
      network_prediction_options: 2,
    };
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(settings));
  }

  #isLocked() {
    if (process.platform !== 'win32') return this.#hasSingletonLock();
    try {
      closeSync(openSync(path.join(this.#profileDir, 'lockfile'), 'r+'));
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EBUSY';
    }
  }

  /** On macOS and Linux the lock is a link to "<host name>-<process id>". */
  #hasSingletonLock() {
    let owner: string;
    try {
      owner = readlinkSync(path.join(this.#profileDir, 'SingletonLock'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
    const dash = owner.lastIndexOf('-');
    const pid = Number(owner.slice(dash + 1));
    // Another computer's process cannot be checked. Chromium refuses it too.
    if (owner.slice(0, dash) !== hostname() || !(pid > 0)) return true;
    try {
      // Signal 0 only checks. A crash leaves the link, and Chromium replaces it.
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ESRCH';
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
