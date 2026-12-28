import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { onTestFinished } from 'vitest';

/** A site that redirects /to?<url>, runs scripts, and logs all it receives. */
export async function hostileSite() {
  const received: string[] = [];
  const server = createServer((request, response) => {
    const { method, url = '/' } = request;
    received.push(`${method} ${url}`);
    if (url.startsWith('/to?')) {
      const [status, link] = decodeURIComponent(url.slice(4)).split(' ');
      response.writeHead(Number(status), { location: link }).end();
      return;
    }
    const isScript = url === '/worker.js' || url === '/shared.js';
    response
      .writeHead(200, {
        'content-type': isScript ? 'text/javascript' : 'text/html',
      })
      .end(
        isScript
          ? url === '/shared.js'
            ? 'fetch("/leak-shared", { method: "POST" })'
            : 'new WebSocket("ws://" + location.host + "/from-worker")'
          : `<title>Page</title><form method="post" action="/send"><input name="a" value="1"><button>Go</button></form>`,
      );
  });
  server.on('upgrade', (request, socket) => {
    received.push(`UPGRADE ${request.url}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, port, received };
}
