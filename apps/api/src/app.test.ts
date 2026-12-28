import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { expect, test } from 'vitest';
import { buildApp } from './app.ts';
import { loggerOptions } from './config/logger.ts';
import { migrate } from './db/migrate.ts';
import { tempDatabase, tempDataDir } from './db/test-database.ts';

test('GET /health returns ok when the database is migrated', async () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const response = await buildApp('silent', db).inject('/health');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: { status: 'ok' },
    error: null,
  });
});

test('GET /health returns 503 when the database is not migrated', async () => {
  const response = await buildApp('silent', tempDatabase()).inject('/health');
  expect(response.statusCode).toBe(503);
  expect(response.json()).toEqual({
    success: false,
    data: null,
    error: {
      code: 'DATABASE_UNAVAILABLE',
      message: 'Database check failed. Run pnpm db:migrate, then see the log.',
    },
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
