import type { ApiResponse, Health } from '@jobpilot/shared';
import Fastify from 'fastify';
import type { Env } from './config/env.ts';
import { loggerOptions } from './config/logger.ts';
import type { Db } from './db/client.ts';

export function buildApp(logLevel: Env['LOG_LEVEL'], db: Db) {
  const app = Fastify({ logger: loggerOptions(logLevel) });

  app.get('/health', (request, reply): ApiResponse<Health> => {
    try {
      // Reads a real table: a bare SELECT 1 passes on an unmigrated database.
      db.$client.prepare('SELECT 1 FROM app_settings').get();
      return { success: true, data: { status: 'ok' }, error: null };
    } catch (error) {
      request.log.error(error, 'Database check failed');
      reply.code(503);
      return {
        success: false,
        data: null,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message:
            'Database check failed. Run pnpm db:migrate, then see the log.',
        },
      };
    }
  });

  return app;
}
