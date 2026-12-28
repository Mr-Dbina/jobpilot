import { Writable } from 'node:stream';
import { inspect } from 'node:util';
import Fastify from 'fastify';
import { expect, test } from 'vitest';
import { buildApp } from './app.ts';
import { loggerOptions } from './config/logger.ts';
import { migrate } from './db/migrate.ts';
import { candidateProfile } from './db/schema.ts';
import { tempDatabase, tempDataDir } from './db/test-database.ts';
import { host, testApp, testEnv } from './test-app.ts';

test('GET /health returns ok when the database is migrated', async () => {
  const dataDir = tempDataDir();
  const db = tempDatabase(dataDir);
  migrate(db, dataDir);
  const response = await buildApp(testEnv(dataDir), db).inject({
    url: '/health',
    headers: { host },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: { status: 'ok' },
    error: null,
  });
});

test('GET /health returns 503 when the database is not migrated', async () => {
  const dataDir = tempDataDir();
  const response = await buildApp(
    testEnv(dataDir),
    tempDatabase(dataDir),
  ).inject({ url: '/health', headers: { host } });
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

test('a database error returns 500, and the error it logs has no email', async () => {
  const { app, db, headers } = await testApp();
  db.$client.exec('DROP TABLE candidate_profile');
  const response = await app.inject({
    url: '/api/v1/profile',
    headers,
  });
  expect(response.statusCode).toBe(500);
  expect(response.json()).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });

  let logged: unknown;
  try {
    db.update(candidateProfile).set({ email: 'private@example.com' }).run();
  } catch (error) {
    logged = error;
  }
  expect(inspect(logged, { depth: 9 })).toContain('no such table');
  expect(inspect(logged, { depth: 9 })).not.toContain('private');
});
