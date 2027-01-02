// Ways out of a page that Playwright's request routing never sees.
import { createSocket } from 'node:dgram';
import { createServer, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from 'playwright';
import { expect, onTestFinished, test, vi } from 'vitest';
import { tempDataDir } from '../db/test-database.ts';
import { testBrowser } from '../test-app.ts';
import type { BrowserManager } from './browser-manager.ts';
import { hostileSite } from './hostile-site.ts';

vi.setConfig({ testTimeout: 30_000 });

/** Counts UDP packets and TCP connections on two free ports. */
async function listeners() {
  const seen = { udp: 0, tcp: 0 };
  const udp = createSocket('udp4').on('message', () => (seen.udp += 1));
  await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));
  const tcp = createServer((socket) => {
    seen.tcp += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => tcp.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    udp.close();
    tcp.close();
  });
  return {
    seen,
    udpPort: udp.address().port,
    tcpPort: (tcp.address() as AddressInfo).port,
  };
}

const tabs: [
  string,
  (browser: BrowserManager, origin: string) => Promise<Page>,
][] = [
  ['the agent tab', (browser, origin) => browser.openForAgent(origin)],
  ['the sign-in tab', (browser) => browser.open()],
  [
    'a sealed form tab',
    async (browser, origin) => {
      const page = await browser.openFormTab(origin);
      await page.goto(origin);
      browser.seal(page);
      return page;
    },
  ],
];

async function open(openTab: (typeof tabs)[number][1], channel?: 'chromium') {
  const site = await hostileSite();
  const browser = testBrowser(tempDataDir(), site.origin, channel);
  const page = await openTab(browser, site.origin);
  if (page.url() === 'about:blank') await page.goto(site.origin);
  site.received.length = 0;
  return { site, browser, page };
}

test('a sealed form tab cannot pass cookies, storage or messages to other tabs', async () => {
  const site = await hostileSite();
  const browser = testBrowser(tempDataDir(), site.origin);
  const form = await browser.openFormTab(site.origin);
  await form.goto(site.origin);
  browser.seal(form);

  const agent = await browser.openForAgent(site.origin);
  await agent.goto(site.origin);
  const signIn = await browser.open();
  await signIn.goto(site.origin);
  const otherForm = await browser.openFormTab(site.origin);
  await otherForm.goto(site.origin);
  const others = [agent, signIn, otherForm];
  for (const page of others) {
    await page.evaluate(() => {
      const heard: string[] = [];
      (window as unknown as { heard: string[] }).heard = heard;
      new BroadcastChannel('handoff').addEventListener('message', (event) =>
        heard.push(String(event.data)),
      );
    });
  }

  const secret = 'form-secret-7f3a';
  site.received.length = 0;
  await form.evaluate((secret) => {
    document.cookie = `handoff=${secret}; max-age=3600; path=/`;
    localStorage.setItem('handoff', secret);
    new BroadcastChannel('handoff').postMessage(secret);
  }, secret);
  await sleep(300);

  for (const page of others) {
    const seen = await page.evaluate(async (secret) => {
      const heard = (window as unknown as { heard: string[] }).heard;
      const leaked = [
        document.cookie,
        localStorage.getItem('handoff') ?? '',
        ...heard,
      ].filter((value) => value.includes(secret));
      if (leaked.length > 0) {
        await fetch(`/leak?secret=${encodeURIComponent(secret)}`).catch(
          () => undefined,
        );
      }
      return leaked;
    }, secret);
    expect(seen).toEqual([]);
  }
  expect(
    site.received.filter(
      (entry) => entry.includes('/leak') || entry.includes(secret),
    ),
  ).toEqual([]);
});

test('each form tab has its own context, copies sign-in cookies and closes with the tab', async () => {
  const site = await hostileSite();
  const browser = testBrowser(tempDataDir(), site.origin);
  const user = await browser.open();
  await user.goto(site.origin);
  await user.context().addCookies([
    { name: 'session', value: 'kept', domain: '127.0.0.1', path: '/' },
    {
      name: 'portal',
      value: 'path-kept',
      domain: '127.0.0.1',
      path: '/jobs',
      httpOnly: true,
      sameSite: 'Strict',
    },
    {
      name: 'unrelated',
      value: 'not-copied',
      domain: 'other.example',
      path: '/',
    },
  ]);

  const formUrl = `${site.origin}/jobs/9/apply`;
  const form = await browser.openFormTab(site.origin, formUrl);
  expect(form.context()).not.toBe(user.context());
  const copied = await form.context().cookies();
  expect(copied).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'session',
        path: '/',
        expires: -1,
      }),
      expect.objectContaining({
        name: 'portal',
        path: '/jobs',
        httpOnly: true,
        sameSite: 'Strict',
      }),
    ]),
  );
  expect(copied.map(({ name }) => name)).not.toContain('unrelated');
  await form.goto(formUrl);
  expect(await form.evaluate(() => document.cookie)).toContain('session=kept');

  await form.evaluate(() => {
    document.cookie = 'formonly=secret; max-age=3600; path=/';
  });
  expect(await user.evaluate(() => document.cookie)).not.toContain(
    'formonly=secret',
  );
  await user.evaluate(() => {
    document.cookie = 'later=parent-only; max-age=3600; path=/';
  });
  expect(
    (await form.context().cookies()).map(({ name }) => name),
  ).not.toContain('later');

  const other = await browser.openFormTab(site.origin);
  await other.goto(site.origin);
  expect(await other.evaluate(() => document.cookie)).not.toContain(
    'formonly=secret',
  );

  const context = form.context();
  let closed = false;
  context.on('close', () => {
    closed = true;
  });
  await browser.closeTab(form);
  await vi.waitFor(() => expect(closed).toBe(true));
});

test('closing the browser closes the isolated form context', async () => {
  const site = await hostileSite();
  const browser = testBrowser(tempDataDir(), site.origin);
  const form = await browser.openFormTab(site.origin);
  await form.goto(site.origin);
  const context = form.context();
  let closed = false;
  context.on('close', () => {
    closed = true;
  });
  await browser.close();
  expect(closed).toBe(true);
  expect(browser.state()).toBe('closed');
});

test.each(tabs)(
  'WebRTC and WebTransport send nothing from %s',
  async (_name, openTab) => {
    const { page } = await open(openTab);
    const { seen, udpPort, tcpPort } = await listeners();
    await page.evaluate(
      async ([udpPort, tcpPort]) => {
        const frame = document.createElement('iframe');
        document.body.append(frame);
        const popup = window.open('about:blank');
        for (const realm of [window, frame.contentWindow, popup]) {
          try {
            const connection = new (realm as typeof window).RTCPeerConnection({
              iceServers: [
                {
                  urls: [
                    `stun:127.0.0.1:${udpPort}`,
                    `turn:127.0.0.1:${tcpPort}?transport=tcp`,
                  ],
                  username: 'leak',
                  credential: 'leak',
                },
              ],
            });
            connection.createDataChannel('leak');
            await connection.setLocalDescription(
              await connection.createOffer(),
            );
          } catch {
            // Blocked, as it should be.
          }
        }
        const link = `https://127.0.0.1:${udpPort}/leak`;
        new WebTransport(link).ready.catch(() => undefined);
        const script = `new WebTransport('${link}').ready.catch(() => undefined)`;
        new Worker(URL.createObjectURL(new Blob([script])));
      },
      [udpPort, tcpPort],
    );
    await sleep(1500);
    expect(seen).toEqual({ udp: 0, tcp: 0 });
  },
);

test.each([tabs[0], tabs[2]])(
  'shared workers, late fetches and sign-in calls send nothing from %s',
  async (_name, openTab) => {
    const { site, page } = await open(openTab);
    await page.evaluate(() => {
      const attempts: (() => unknown)[] = [
        () => new SharedWorker('/shared.js'),
        () =>
          (window as unknown as { fetchLater: typeof fetch }).fetchLater(
            '/leak-later',
            { method: 'POST', activateAfter: 0 } as RequestInit,
          ),
        () =>
          void navigator.credentials
            .get({
              identity: {
                providers: [{ configURL: '/leak-fedcm', clientId: 'x' }],
              },
            } as CredentialRequestOptions)
            .catch(() => undefined),
      ];
      for (const attempt of attempts) {
        try {
          void attempt();
        } catch {
          // Blocked, as it should be.
        }
      }
    });
    await sleep(700);
    expect(site.received).toEqual([]);
  },
);

test('a sealed form tab cannot download, preload or connect ahead', async () => {
  // The light headless shell ignores the setting that turns preloading off.
  const { site, page } = await open(tabs[2][1], 'chromium');
  const { seen, tcpPort } = await listeners();
  await page.evaluate((port) => {
    const link = document.createElement('a');
    link.href = '/leak-download';
    link.download = 'x';
    link.click();
    const hint = document.createElement('link');
    hint.rel = 'preconnect';
    hint.href = `http://127.0.0.1:${port}`;
    const rules = document.createElement('script');
    rules.type = 'speculationrules';
    const list = (url: string) => [
      { source: 'list', urls: [url], eagerness: 'immediate' },
    ];
    rules.textContent = JSON.stringify({
      prefetch: list('/leak-prefetch'),
      prerender: list('/leak-prerender'),
    });
    document.head.append(hint, rules);
  }, tcpPort);
  await sleep(1000);
  expect(site.received).toEqual([]);
  expect(seen.tcp).toBe(0);
});

test.each([
  ['JobPilot', (browser: BrowserManager, page: Page) => browser.closeTab(page)],
  ['the user', (_browser: BrowserManager, page: Page) => page.close()],
])(
  'a form tab sends nothing when %s closes it, and cannot close itself',
  async (_name, close) => {
    const { site, browser, page } = await open(tabs[2][1]);
    await page.evaluate(() => {
      for (const type of ['visibilitychange', 'pagehide', 'unload']) {
        window.addEventListener(type, () => {
          navigator.sendBeacon('/leak-beacon');
          void fetch('/leak-get', { keepalive: true }).catch(() => undefined);
        });
      }
      window.close();
    });
    await sleep(300);
    expect(page.isClosed()).toBe(false);
    await close(browser, page);
    expect(page.isClosed()).toBe(true);
    await sleep(500);
    expect(site.received).toEqual([]);
  },
);

/** Sends about one request a millisecond: Chromium runs timers every 4 ms. */
function flood(method: string) {
  const send = () => {
    for (let count = 0; count < 4; count += 1) {
      const link = `/flood?at=${Date.now()}`;
      void fetch(link, { method, keepalive: count === 0 }).catch(
        () => undefined,
      );
    }
  };
  setInterval(send, 1);
}

type Close = (browser: BrowserManager, page: Page) => Promise<void>;
const byJobPilot: Close = (browser, page) => browser.closeTab(page);
const byUser: Close = (_browser, page) => page.close();
const withBrowser: Close = (browser) => browser.close();

/** Closes three flooding form tabs, and expects nothing from them after that. */
async function expectNoEscape(
  close: Close,
  kind: 'guarded' | 'sealed',
  method: string,
) {
  const site = await hostileSite();
  const escaped: string[] = [];
  for (let round = 0; round < 3; round += 1) {
    const browser = testBrowser(tempDataDir(), site.origin);
    const page = await browser.openFormTab(site.origin);
    await page.goto(site.origin);
    if (kind === 'sealed') browser.seal(page);
    site.received.length = 0;
    await page.evaluate(flood, method);
    await sleep(300);
    const closedAt = Date.now();
    await close(browser, page);
    await sleep(300);
    const floods = site.received.filter((entry) => entry.includes('/flood'));
    escaped.push(
      ...floods.filter(
        (entry) =>
          // A guarded tab may read from its portal until it starts to close.
          kind === 'sealed' ||
          method === 'POST' ||
          Number(entry.split('at=')[1]) > closedAt,
      ),
    );
    await browser.close();
  }
  expect(escaped).toEqual([]);
}

test.each([
  ['GET', 'guarded', 'JobPilot closes it', byJobPilot],
  ['POST', 'guarded', 'JobPilot closes it', byJobPilot],
  ['GET', 'sealed', 'JobPilot closes it', byJobPilot],
  ['POST', 'sealed', 'JobPilot closes it', byJobPilot],
  ['GET', 'guarded', 'JobPilot closes the browser', withBrowser],
  ['POST', 'guarded', 'JobPilot closes the browser', withBrowser],
  ['GET', 'sealed', 'JobPilot closes the browser', withBrowser],
  ['POST', 'sealed', 'JobPilot closes the browser', withBrowser],
  ['GET', 'guarded', 'the user closes it', byUser],
  ['POST', 'guarded', 'the user closes it', byUser],
  ['GET', 'sealed', 'the user closes it', byUser],
  ['POST', 'sealed', 'the user closes it', byUser],
] as const)(
  'no %s of a flooding %s form tab gets out once %s',
  (method, kind, _name, close) => expectNoEscape(close, kind, method),
  120_000,
);

test('no HTTPS connection of a flooding sealed form tab starts once the user closes it', async () => {
  const { page } = await open(tabs[2][1]);
  const { seen, tcpPort } = await listeners();
  await page.evaluate((port) => {
    setInterval(() => {
      for (const method of ['GET', 'POST']) {
        const link = `https://127.0.0.1:${port}/flood`;
        void fetch(link, { method, mode: 'no-cors', keepalive: true }).catch(
          () => undefined,
        );
      }
    }, 1);
  }, tcpPort);
  await sleep(300);
  await page.close();
  await sleep(500);
  expect(seen.tcp).toBe(0);
});

test('no WebSocket leaves a form tab, even to a host with an open tunnel', async () => {
  const { seen, tcpPort } = await listeners();
  const origin = `https://127.0.0.1:${tcpPort}`;
  // The test answers this page itself, but the gate has allowed the host.
  const page = await testBrowser(tempDataDir()).openFormTab(origin);
  await page.goto(origin);
  await page.evaluate(async (port) => {
    const script = (scheme: string) =>
      `new WebSocket('${scheme}://127.0.0.1:${port}/leak')`;
    new Worker(URL.createObjectURL(new Blob([script('wss')])));
    await new Promise((resolve) => {
      new WebSocket(`wss://127.0.0.1:${port}/leak`).onclose = resolve;
    });
  }, tcpPort);
  await sleep(500);
  expect(seen.tcp).toBe(0);
});

test('no proxy of a form tab is left once its tab or the browser closes', async () => {
  const site = await hostileSite();
  const browser = testBrowser(tempDataDir(), site.origin);
  await browser.open();
  const servers = () =>
    process.getActiveResourcesInfo().filter((name) => name === 'TCPServerWrap')
      .length;
  const before = servers();
  const openForm = async () => {
    const page = await browser.openFormTab(site.origin);
    await page.goto(site.origin);
    return page;
  };
  for (const close of [byJobPilot, byUser]) {
    const page = await openForm();
    expect(servers()).toBe(before + 1);
    await close(browser, page);
    await vi.waitFor(() => expect(servers()).toBe(before));
  }
  await openForm();
  await openForm();
  expect(servers()).toBe(before + 2);
  await browser.close();
  // The browser's own HTTPS tunnel goes too.
  await vi.waitFor(() => expect(servers()).toBe(before - 1));
});
