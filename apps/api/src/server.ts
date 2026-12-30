import { buildApp } from './app.ts';
import { ClaudeCli } from './browser/claude-cli.ts';
import { loadEnv } from './config/env.ts';
import { openDatabase } from './db/client.ts';
import { assertMigrated } from './db/migrate.ts';

try {
  const env = loadEnv(process.env);
  try {
    const db = openDatabase(env.DATA_DIR);
    assertMigrated(db);
    const claude = new ClaudeCli(env.CLAUDE_CLI_BIN, env.CLAUDE_MODEL);
    const app = buildApp(env, db, undefined, claude);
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
    // One short model call. The result shows in GET /browser/status.
    void claude.checkIsolation().then((status) => app.log.info(status));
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
