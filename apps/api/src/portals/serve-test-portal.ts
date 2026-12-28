import { startTestPortal } from './test-portal.ts';

const portal = await startTestPortal(4100);
console.log(`Test portal: ${portal.origin}. Press Ctrl+C to stop.`);
process.once('exit', () =>
  console.log(`Non-GET requests received: ${portal.writes.length}`),
);
process.once('SIGINT', () => process.exit());
