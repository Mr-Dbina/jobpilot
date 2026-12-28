// Runs the web app, the API and the test portal together. The ports and
// folders differ from `pnpm dev`, so the demo never shows or changes real data.
import path from 'node:path';
import { createServer } from 'vite';
import { loadEnv } from './config/env.ts';
import { openDatabase } from './db/client.ts';
import { migrate } from './db/migrate.ts';
import { seedDemo } from './demo-data.ts';
import { startTestPortal } from './portals/test-portal.ts';

try {
  const portal = await startTestPortal(4100);
  const web = 'http://127.0.0.1:5174';
  Object.assign(process.env, {
    API_HOST: '127.0.0.1',
    API_PORT: '3002',
    WEB_ORIGIN: web,
    DATA_DIR: 'demo-data',
    BROWSER_PROFILE_DIR: 'demo-data/browser-profile',
    TEST_PORTAL_ORIGIN: portal.origin,
    LOG_LEVEL: 'warn',
  });
  process.env.CLAUDE_CLI_BIN ??= 'claude';

  const { DATA_DIR } = loadEnv(process.env);
  const db = openDatabase(DATA_DIR);
  migrate(db, DATA_DIR);
  seedDemo(db, DATA_DIR);
  db.$client.close();

  // Reads the ports from process.env. Started before the API, so a taken port
  // ends the demo before Chromium or Claude start.
  const vite = await createServer({
    root: path.resolve(import.meta.dirname, '../../web'),
    logLevel: 'warn',
  });
  await vite.listen();
  await import('./server.ts');
  process.once('exit', () =>
    console.log(
      `Test portal: ${portal.writes.length} non-GET requests, ${portal.received.length} applications received.`,
    ),
  );
  console.log(`Demo: ${web} (test portal data only). Press Ctrl+C to stop.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
