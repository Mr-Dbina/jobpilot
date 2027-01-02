import { createServer, type IncomingMessage } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';

/** Joins a client to the address it asks for, without looking inside. */
export function passThrough(
  request: IncomingMessage,
  client: Socket,
  head: Buffer,
) {
  const target = `http://${request.url}`;
  if (!URL.canParse(target)) return void client.destroy();
  const { hostname, port } = new URL(target);
  const portal = connect(
    Number(port || 80),
    hostname.replace(/^\[|\]$/g, ''),
    () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      portal.write(head);
      portal.pipe(client).pipe(portal);
    },
  );
  // Either end can drop the connection at any time.
  portal.on('error', () => client.destroy());
  client.on('error', () => portal.destroy());
  client.on('close', () => portal.destroy());
}

/**
 * A local proxy that passes HTTPS connections on, still encrypted. It exists
 * because Chromium refuses WebTransport as soon as HTTPS goes through a proxy,
 * in workers too, and it has no switch for that.
 */
export async function startHttpsTunnel() {
  const server = createServer((_request, response) =>
    response.writeHead(405).end(),
  );
  server.on('connect', passThrough);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  // Chromium's connections end with it, so only the listener needs closing.
  const { port } = server.address() as AddressInfo;
  return { port, close: () => void server.close() };
}
