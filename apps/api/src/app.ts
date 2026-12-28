import type { ApiResponse, Health } from '@jobpilot/shared';
import Fastify from 'fastify';
import type { Env } from './config/env.ts';
import { loggerOptions } from './config/logger.ts';

export function buildApp(logLevel: Env['LOG_LEVEL']) {
  const app = Fastify({ logger: loggerOptions(logLevel) });

  app.get('/health', (): ApiResponse<Health> => ({
    success: true,
    data: { status: 'ok' },
    error: null,
  }));

  return app;
}
