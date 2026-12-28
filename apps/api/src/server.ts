import { buildApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { openDatabase } from './db/client.ts';

try {
  const env = loadEnv(process.env);
  try {
    const db = openDatabase(env.DATA_DIR);
    const app = buildApp(env, db);
    // Closes Chromium normally, so it saves sign-ins to the profile.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      process.once(signal, () => {
        void app.close().finally(() => {
          db.$client.close();
          process.exit();
        });
      });
    }
    await app.listen({ host: env.API_HOST, port: env.API_PORT });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    throw new Error(
      `Port ${env.API_PORT} is already in use. Stop the other program or change API_PORT in .env.`,
      { cause: error },
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
