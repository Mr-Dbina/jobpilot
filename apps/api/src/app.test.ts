import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { expect, test } from 'vitest';
import { buildApp } from './app.ts';
import { loggerOptions } from './config/logger.ts';

test('GET /health returns the liveness envelope', async () => {
  const response = await buildApp('silent').inject('/health');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: { status: 'ok' },
    error: null,
  });
});

test('logs redact cookie, x-local-token, email and phone', () => {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      output += chunk.toString();
      done();
    },
  });
  const { log } = Fastify({ logger: { ...loggerOptions('info'), stream } });
  const secrets = {
    cookie: 'SECRET',
    'x-local-token': 'SECRET',
    email: 'SECRET',
    phone: 'SECRET',
  };
  log.info({ ...secrets, kept: 'visible' });
  log.info({ profile: secrets });
  log.info({ request: { headers: secrets } });

  expect(output).toContain('visible');
  expect(output.match(/\[Redacted\]/g)).toHaveLength(12);
  expect(output).not.toContain('SECRET');
});
