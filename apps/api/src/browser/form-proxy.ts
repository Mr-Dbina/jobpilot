import {
  createServer,
  request as send,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { pipeline } from 'node:stream';
import type { Browser } from 'playwright';
import { passThrough } from './https-tunnel.ts';

const idleMs = 120_000;

/** Headers that belong to one connection, not to the request. */
const hopHeaders = new Set(['connection', 'keep-alive', 'proxy-connection']);

const endToEnd = (raw: string[]) =>
  raw.filter(
    (_, index) => !hopHeaders.has((raw[index & ~1] ?? '').toLowerCase()),
  );

/**
 * The only way to the network for one form tab. It refuses everything that the
 * write gate has not let through. Chromium drops the gate when a tab dies and
 * sends the requests it still held, before JobPilot hears of the close.
 *
 * Plain HTTP is checked request by request. HTTPS stays encrypted, so there
 * only the host is checked, and an open tunnel passes anything until `cut`.
 */
export async function startFormProxy() {
  const sockets = new Set<Socket>();
  /** How many times each "METHOD url" may still pass. */
  const passes = new Map<string, number>();
  const tunnelHosts = new Set<string>();

  function forward(request: IncomingMessage, response: ServerResponse) {
    const { method = '', url: link = '' } = request;
    const key = `${method} ${link}`;
    const left = passes.get(key) ?? 0;
    if (left === 0 || !link.startsWith('http://')) {
      return void request.socket.destroy();
    }
    if (left === 1) passes.delete(key);
    else passes.set(key, left - 1);
    const url = new URL(link);
    const portal = send({
      agent: false,
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || 80,
      method,
      path: url.pathname + url.search,
      headers: endToEnd(request.rawHeaders),
    });
    portal.on('response', (answer) => {
      response.writeHead(
        answer.statusCode ?? 502,
        answer.statusMessage,
        endToEnd(answer.rawHeaders),
      );
      pipeline(answer, response, () => undefined);
    });
    // Either end can drop the connection at any time.
    portal.on('error', () => response.destroy());
    response.on('close', () => portal.destroy());
    pipeline(request, portal, () => undefined);
  }

  const server = createServer(forward);
  server.timeout = idleMs;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (_request, socket) => socket.destroy());
  server.on('connect', (request, client: Socket, head: Buffer) => {
    if (!tunnelHosts.has(request.url ?? '')) return void client.destroy();
    client.setTimeout(idleMs, () => client.destroy());
    passThrough(request, client, head);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });

  /** Ends every connection and takes back every pass. */
  const cut = () => {
    passes.clear();
    tunnelHosts.clear();
    for (const socket of sockets) socket.destroy();
  };
  return {
    port: (server.address() as AddressInfo).port,
    /** Lets one request through that the write gate has allowed. */
    allow(method: string, link: string) {
      const url = new URL(link);
      if (url.protocol === 'https:') {
        tunnelHosts.add(`${url.hostname}:${url.port || 443}`);
      } else {
        const key = `${method} ${link}`;
        passes.set(key, (passes.get(key) ?? 0) + 1);
      }
    },
    cut,
    /** Only once the tab's context is gone: another program may get the port. */
    close: () => {
      cut();
      server.close();
    },
  };
}

export type FormProxy = Awaited<ReturnType<typeof startFormProxy>>;

type ContextOptions = { proxy?: { server: string } };
type BrowserInternals = {
  doCreateNewContext(options: ContextOptions): Promise<unknown>;
};

/**
 * Keeps WebSockets away from a context's proxy, where an encrypted one looks
 * like any HTTPS connection. Chromium takes a proxy for each kind of address,
 * but Playwright's own option holds only one for all.
 */
// shortcut: uses Playwright internals (1.66.1), replace once newContext takes proxy rules for each scheme
export function splitContextProxies(browser: Browser, deadProxy: string) {
  const { _connection: connection } = browser as unknown as {
    _connection?: { toImpl?: (object: Browser) => BrowserInternals };
  };
  const internals = connection?.toImpl?.(browser);
  if (typeof internals?.doCreateNewContext !== 'function') {
    throw new Error('This Playwright version cannot isolate form tabs.');
  }
  const create = internals.doCreateNewContext.bind(internals);
  internals.doCreateNewContext = (options) => {
    const server = options.proxy?.server;
    return create({
      ...options,
      ...(server && {
        proxyOverride: {
          server: `http=${server};https=${server};socks=${deadProxy}`,
          bypass: '<-loopback>',
        },
      }),
    });
  };
}
