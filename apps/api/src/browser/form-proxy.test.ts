import { connect, createServer, type AddressInfo } from 'node:net';
import { expect, onTestFinished, test } from 'vitest';
import { startFormProxy } from './form-proxy.ts';
import { hostileSite } from './hostile-site.ts';

async function startProxy() {
  const proxy = await startFormProxy();
  onTestFinished(proxy.close);
  return proxy;
}

/** Sends raw text, and gives all that came back once the connection ends. */
function ask(port: number, text: string) {
  const socket = connect(port, '127.0.0.1');
  let answer = '';
  socket.setEncoding('utf8').on('data', (data) => (answer += String(data)));
  socket.on('error', () => undefined);
  socket.write(text);
  const ended = new Promise<string>((resolve) =>
    socket.on('close', () => resolve(answer)),
  );
  return { socket, ended, answer: () => answer };
}

const plain = (method: string, link: string, headers = '') =>
  `${method} ${link} HTTP/1.1\r\nhost: x\r\n${headers}\r\n`;

test('passes only what was allowed, as often as it was allowed', async () => {
  const site = await hostileSite();
  const proxy = await startProxy();
  const link = `${site.origin}/page?a=1`;
  const end = 'connection: close\r\n';
  expect(await ask(proxy.port, plain('GET', link, end)).ended).toBe('');

  proxy.allow('GET', link);
  expect(await ask(proxy.port, plain('POST', link, end)).ended).toBe('');
  expect(await ask(proxy.port, plain('GET', `${link}2`, end)).ended).toBe('');
  expect(site.received).toEqual([]);
  expect(await ask(proxy.port, plain('GET', link, end)).ended).toContain(
    '<title>Page</title>',
  );
  expect(await ask(proxy.port, plain('GET', link, end)).ended).toBe('');
  expect(site.received).toEqual(['GET /page?a=1']);

  proxy.allow('GET', link);
  proxy.cut();
  expect(await ask(proxy.port, plain('GET', link, end)).ended).toBe('');
  expect(site.received).toHaveLength(1);
});

test('refuses a WebSocket, even to an allowed address', async () => {
  const site = await hostileSite();
  const proxy = await startProxy();
  const link = `${site.origin}/socket`;
  proxy.allow('GET', link);
  const upgrade = 'connection: Upgrade\r\nupgrade: websocket\r\n';
  expect(await ask(proxy.port, plain('GET', link, upgrade)).ended).toBe('');
  expect(site.received).toEqual([]);
});

test('a cut ends open tunnels at both ends and refuses new ones', async () => {
  const heard: string[] = [];
  let open = 0;
  const portal = createServer((socket) => {
    open += 1;
    socket.on('data', (data) => {
      heard.push(String(data));
      socket.write('ok');
    });
    socket.on('error', () => undefined);
    socket.on('close', () => (open -= 1));
  });
  await new Promise<void>((resolve) =>
    portal.listen(0, '127.0.0.1', () => resolve()),
  );
  onTestFinished(() => void portal.close());
  const host = `127.0.0.1:${(portal.address() as AddressInfo).port}`;
  const proxy = await startProxy();
  const connectTo = `CONNECT ${host} HTTP/1.1\r\n\r\n`;
  expect(await ask(proxy.port, connectTo).ended).toBe('');

  proxy.allow('GET', `https://${host}/form`);
  const tunnel = ask(proxy.port, connectTo);
  await expect.poll(tunnel.answer).toContain('200 Connection Established');
  // Known limit: the proxy cannot tell a POST from a GET in here.
  tunnel.socket.write('encrypted');
  await expect.poll(tunnel.answer).toContain('ok');

  proxy.cut();
  tunnel.socket.write('late');
  await tunnel.ended;
  await expect.poll(() => open).toBe(0);
  expect(await ask(proxy.port, connectTo).ended).toBe('');
  expect(heard).toEqual(['encrypted']);
});
