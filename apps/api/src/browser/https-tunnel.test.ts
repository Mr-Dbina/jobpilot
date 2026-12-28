import { connect, createServer, type AddressInfo } from 'node:net';
import { expect, onTestFinished, test } from 'vitest';
import { startHttpsTunnel } from './https-tunnel.ts';

async function ask(port: number, text: string) {
  const socket = connect(port, '127.0.0.1');
  let answer = '';
  socket.setEncoding('utf8').on('data', (data) => (answer += String(data)));
  socket.on('error', () => undefined);
  socket.write(text);
  await new Promise((resolve) => socket.on('close', resolve));
  return answer;
}

test('passes a connection on, and closes when the other end is gone', async () => {
  const tunnel = await startHttpsTunnel();
  onTestFinished(tunnel.close);
  const portal = createServer((socket) =>
    socket.once('data', (data) => socket.end(`got ${String(data)}`)),
  );
  await new Promise<void>((resolve) =>
    portal.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = portal.address() as AddressInfo;
  const connectTo = `CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`;
  expect(await ask(tunnel.port, `${connectTo}hello`)).toBe(
    'HTTP/1.1 200 Connection Established\r\n\r\ngot hello',
  );
  await new Promise((resolve) => portal.close(resolve));
  expect(await ask(tunnel.port, connectTo)).toBe('');
});
