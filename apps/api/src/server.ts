import { buildApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { openDatabase } from './db/client.ts';

try {
  const env = loadEnv(process.env);
  try {
    await buildApp(env.LOG_LEVEL, openDatabase(env.DATA_DIR)).listen({
      host: env.API_HOST,
      port: env.API_PORT,
    });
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
