import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Env } from './config/env.ts';
import { AppError, ok } from './errors.ts';

/**
 * Checks Host and Origin on every request and adds GET /boot. Returns the
 * token check, which the caller applies to the /api/v1 routes.
 */
export function addGuard(app: FastifyInstance, env: Env) {
  // The web app calls through the Vite proxy in dev, or the API itself.
  const origins = [env.WEB_ORIGIN, `http://${env.API_HOST}:${env.API_PORT}`];
  const hosts = origins.map((origin) => origin.replace('http://', ''));
  const token = randomBytes(32).toString('hex');

  app.addHook('onRequest', (request, reply, done) => {
    reply.header('cache-control', 'no-store');
    const { host = '', origin } = request.headers;
    if (!hosts.includes(host)) {
      throw new AppError(403, 'HOST_NOT_ALLOWED', 'Host is not allowed.');
    }
    if (origin !== undefined && !origins.includes(origin)) {
      throw new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Origin is not allowed.');
    }
    done();
  });

  app.get('/boot', (request) => {
    if (request.headers['sec-fetch-site'] !== 'same-origin') {
      throw new AppError(
        403,
        'CROSS_SITE_BOOT',
        'Only the JobPilot web app can read the token.',
      );
    }
    return ok({ token });
  });

  return (request: FastifyRequest, _reply: unknown, done: () => void) => {
    const sent = Buffer.from(String(request.headers['x-local-token'] ?? ''));
    const expected = Buffer.from(token);
    if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
      throw new AppError(
        401,
        'INVALID_TOKEN',
        'X-Local-Token is missing or out of date. Read GET /boot again.',
      );
    }
    done();
  };
}
