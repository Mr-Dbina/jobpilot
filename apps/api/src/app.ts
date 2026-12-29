import { finished } from 'node:stream/promises';
import type { ApiResponse, Health } from '@jobpilot/shared';
import Fastify, { type FastifyError } from 'fastify';
import { ZodError } from 'zod';
import { BrowserManager } from './browser/browser-manager.ts';
import { ClaudeCli } from './browser/claude-cli.ts';
import type { Env } from './config/env.ts';
import { loggerOptions } from './config/logger.ts';
import type { Db } from './db/client.ts';
import { AppError } from './errors.ts';
import { addGuard } from './guard.ts';
import { testPortalAdapter } from './portals/adapter.ts';
import { applicationRoutes } from './routes/applications.ts';
import { browserRoutes } from './routes/browser.ts';
import { jobRoutes } from './routes/jobs.ts';
import { profileRoutes } from './routes/profile.ts';
import { snippetRoutes } from './routes/qa-snippets.ts';
import { runRoutes } from './routes/runs.ts';
import { settingsRoutes } from './routes/settings.ts';
import { fetchPublicJson, type FetchJson } from './services/fetch-json.ts';
import { FormReview } from './services/form-review.ts';
import { RunLog } from './services/run-log.ts';
import {
  RunOrchestrator,
  type ActionDelay,
  type Claude,
} from './services/run-orchestrator.ts';

const failure = (code: string, message: string): ApiResponse<never> => ({
  success: false,
  data: null,
  error: { code, message },
});

export function buildApp(
  env: Env,
  db: Db,
  browser = new BrowserManager(env.BROWSER_PROFILE_DIR),
  claude: Claude = new ClaudeCli(env.CLAUDE_CLI_BIN, env.CLAUDE_MODEL),
  actionDelay?: ActionDelay,
  fetchJson: FetchJson = fetchPublicJson,
) {
  const app = Fastify({ logger: loggerOptions(env.LOG_LEVEL) });
  const adapter = env.TEST_PORTAL_ORIGIN
    ? testPortalAdapter(env.TEST_PORTAL_ORIGIN)
    : undefined;
  const runLog = new RunLog(db);
  const forms = new FormReview(
    db,
    browser,
    adapter,
    env.DATA_DIR,
    runLog,
    app.log,
  );
  const runs = new RunOrchestrator(
    db,
    browser,
    claude,
    adapter,
    forms,
    runLog,
    app.log,
    actionDelay,
  );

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
    if (status === 413 || status === 429) {
      // Reads and drops the rest: answering while the client still sends makes
      // the Vite proxy report 502 instead.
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

  app.addHook('onReady', (done) => {
    runs.recover();
    done();
  });
  // Ends the event streams, which would otherwise keep the server open.
  app.addHook('preClose', () => runs.close());
  // Ends a running sync or draft, which would otherwise hold up the exit.
  const closing = new AbortController();
  app.addHook('preClose', (done) => {
    closing.abort();
    done();
  });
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
      browserRoutes(api, browser, claude, runs, env.TEST_PORTAL_ORIGIN);
      runRoutes(api, db, runs, runLog);
      applicationRoutes(api, db, forms, claude, closing.signal);
      jobRoutes(api, db, fetchJson, closing.signal);
      done();
    },
    { prefix: '/api/v1' },
  );

  return app;
}
