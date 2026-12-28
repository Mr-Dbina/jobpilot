import { finished } from 'node:stream/promises';
import type { ApiResponse, Health } from '@jobpilot/shared';
import Fastify, { type FastifyError } from 'fastify';
import { ZodError } from 'zod';
import { BrowserManager } from './browser/browser-manager.ts';
import type { Env } from './config/env.ts';
import { loggerOptions } from './config/logger.ts';
import type { Db } from './db/client.ts';
import { AppError } from './errors.ts';
import { addGuard } from './guard.ts';
import { browserRoutes } from './routes/browser.ts';
import { profileRoutes } from './routes/profile.ts';
import { snippetRoutes } from './routes/qa-snippets.ts';
import { settingsRoutes } from './routes/settings.ts';

const failure = (code: string, message: string): ApiResponse<never> => ({
  success: false,
  data: null,
  error: { code, message },
});

export function buildApp(
  env: Env,
  db: Db,
  browser = new BrowserManager(env.BROWSER_PROFILE_DIR),
) {
  const app = Fastify({ logger: loggerOptions(env.LOG_LEVEL) });

  app.setErrorHandler<FastifyError>(async (error, request, reply) => {
    if (error instanceof ZodError) {
      const problems = error.issues.map((issue) =>
        [issue.path.join('.'), issue.message].filter(Boolean).join(': '),
      );
      return reply
        .code(400)
        .send(failure('VALIDATION_ERROR', problems.join('; ')));
    }
    const status = error.statusCode ?? 500;
    if (status === 413) {
      // Reads and drops the rest: answering while the client still sends makes
      // the Vite proxy report 502 instead of 413.
      await finished(request.raw.resume()).catch(() => undefined);
    }
    if (status < 500 || error instanceof AppError) {
      return reply.code(status).send(failure(error.code, error.message));
    }
    request.log.error(error);
    return reply
      .code(status)
      .send(
        failure('INTERNAL_ERROR', 'Something went wrong. See the API log.'),
      );
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send(failure('NOT_FOUND', 'No such route.')),
  );

  app.addHook('onClose', () => browser.close());

  const checkToken = addGuard(app, env);

  app.get('/health', (request, reply): ApiResponse<Health> => {
    try {
      // Reads a real table: a bare SELECT 1 passes on an unmigrated database.
      db.$client.prepare('SELECT 1 FROM app_settings').get();
      return { success: true, data: { status: 'ok' }, error: null };
    } catch (error) {
      request.log.error(error, 'Database check failed');
      reply.code(503);
      return failure(
        'DATABASE_UNAVAILABLE',
        'Database check failed. Run pnpm db:migrate, then see the log.',
      );
    }
  });

  app.register(
    (api, _options, done) => {
      api.addHook('onRequest', checkToken);
      profileRoutes(api, db, env.DATA_DIR);
      snippetRoutes(api, db);
      settingsRoutes(api, db);
      browserRoutes(api, browser, env.CLAUDE_CLI_BIN);
      done();
    },
    { prefix: '/api/v1' },
  );

  return app;
}
