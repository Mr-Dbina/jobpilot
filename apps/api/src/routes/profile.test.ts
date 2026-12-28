import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { testApp } from '../test-app.ts';

type Setup = Awaited<ReturnType<typeof testApp>>;

const profileUrl = '/api/v1/profile';
const cvUrl = '/api/v1/profile/cv';
const snippetsUrl = '/api/v1/qa-snippets';

const profile = {
  full_name: 'Test User',
  email: 'test@example.com',
  phone: '+63 900 000 0000',
  location: 'Legazpi',
  summary: 'CS student',
  skills: ['TypeScript', 'Python'],
  links: ['https://example.com/me'],
  target_hours: 520,
  preferred_setup: 'remote',
  cv_text: 'Pasted CV text',
};

describe('profile', () => {
  test('GET returns the empty profile without the stored CV name', async () => {
    const { app, headers } = await testApp();
    const response = await app.inject({ url: profileUrl, headers });
    expect(response.json()).toEqual({
      success: true,
      data: {
        full_name: '',
        email: '',
        phone: '',
        location: '',
        summary: '',
        skills: [],
        links: [],
        target_hours: null,
        preferred_setup: '',
        cv_text: '',
        cv_file_name: null,
        updated_at: expect.any(String) as string,
      },
      error: null,
    });
  });

  test('PUT saves every field and sets updated_at', async () => {
    const { app, db, headers } = await testApp();
    db.$client.exec("UPDATE candidate_profile SET updated_at = '2020-01-01'");
    const put = await app.inject({
      method: 'PUT',
      url: profileUrl,
      headers,
      payload: profile,
    });
    expect(put.statusCode).toBe(200);
    const { data } = (await app.inject({ url: profileUrl, headers })).json<{
      data: { updated_at: string };
    }>();
    expect(data).toMatchObject(profile);
    expect(Date.now() - Date.parse(data.updated_at)).toBeLessThan(10_000);
  });

  test.each([
    { email: 'not-an-email' },
    { target_hours: 0 },
    { target_hours: 1.5 },
    { skills: 'TypeScript' },
    { links: ['javascript:alert(1)'] },
    { full_name: undefined },
    { cv_stored_name: '../../secret' },
  ])('PUT refuses %j with 400', async (change) => {
    const { app, headers } = await testApp();
    const response = await app.inject({
      method: 'PUT',
      url: profileUrl,
      headers,
      payload: { ...profile, ...change },
    });
    expect(response.statusCode).toBe(400);
  });

  test('PUT accepts an empty email and no target hours', async () => {
    const { app, headers } = await testApp();
    const response = await app.inject({
      method: 'PUT',
      url: profileUrl,
      headers,
      payload: { ...profile, email: '', target_hours: null },
    });
    expect(response.statusCode).toBe(200);
  });
});

describe('Q&A snippets', () => {
  const snippet = { question_pattern: 'OJT hours?', answer_text: '520' };

  test('create, list, update and delete', async () => {
    const { app, db, headers } = await testApp();
    const created = await app.inject({
      method: 'POST',
      url: snippetsUrl,
      headers,
      payload: snippet,
    });
    expect(created.statusCode).toBe(201);
    const { id } = created.json<{ data: { id: number } }>().data;

    db.$client.exec("UPDATE qa_snippets SET updated_at = '2020-01-01'");
    const updated = await app.inject({
      method: 'PUT',
      url: `${snippetsUrl}/${id}`,
      headers,
      payload: { ...snippet, answer_text: '520 hours' },
    });
    const { data } = updated.json<{ data: { updated_at: string } }>();
    expect(data).toMatchObject({ id, answer_text: '520 hours' });
    expect(Date.now() - Date.parse(data.updated_at)).toBeLessThan(10_000);

    const list = () => app.inject({ url: snippetsUrl, headers });
    expect((await list()).json()).toMatchObject({ data: [data] });

    const deleted = await app.inject({
      method: 'DELETE',
      url: `${snippetsUrl}/${id}`,
      headers,
    });
    expect(deleted.statusCode).toBe(200);
    expect((await list()).json()).toMatchObject({ data: [] });
  });

  test('refuses blank text', async () => {
    const { app, headers } = await testApp();
    const response = await app.inject({
      method: 'POST',
      url: snippetsUrl,
      headers,
      payload: { ...snippet, answer_text: '   ' },
    });
    expect(response.statusCode).toBe(400);
  });

  test.each([
    ['PUT', '99', 404],
    ['DELETE', '99', 404],
    ['PUT', 'abc', 400],
    ['DELETE', '1.5', 400],
  ] as const)('%s /%s returns %i', async (method, id, status) => {
    const { app, headers } = await testApp();
    const response = await app.inject({
      method,
      url: `${snippetsUrl}/${id}`,
      headers,
      ...(method === 'PUT' && { payload: snippet }),
    });
    expect(response.statusCode).toBe(status);
  });
});

describe('CV', () => {
  const pdf = Buffer.from('%PDF-1.7\nfake body');
  const upload = (
    { app, headers }: Setup,
    payload: Buffer,
    extra: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: cvUrl,
      headers: {
        ...headers,
        'content-type': 'application/pdf',
        'x-file-name': 'My%20CV%20%C3%B1.pdf',
        ...extra,
      },
      payload,
    });
  const stored = (setup: Setup) => {
    const folder = path.join(setup.dataDir, 'cv');
    return existsSync(folder) ? readdirSync(folder) : [];
  };
  const get = ({ app, headers }: Setup) => app.inject({ url: cvUrl, headers });

  test('upload stores the file under a UUID name and GET returns it', async () => {
    const setup = await testApp();
    setup.db.$client.exec(
      "UPDATE candidate_profile SET updated_at = '2020-01-01'",
    );
    const response = await upload(setup, pdf);
    expect(response.statusCode).toBe(201);
    const { data } = response.json<{ data: { updated_at: string } }>();
    expect(data).toMatchObject({ cv_file_name: 'My CV ñ.pdf', cv_text: '' });
    expect(Date.now() - Date.parse(data.updated_at)).toBeLessThan(10_000);

    expect(stored(setup)).toEqual([
      expect.stringMatching(/^[0-9a-f-]{36}\.pdf$/),
    ]);
    const download = await get(setup);
    expect(download.statusCode).toBe(200);
    expect(download.headers).toMatchObject({
      'content-type': 'application/pdf',
      'x-content-type-options': 'nosniff',
      'content-disposition': "inline; filename*=UTF-8''My%20CV%20%C3%B1.pdf",
    });
    expect(download.rawPayload).toEqual(pdf);
  });

  test('the sixth upload within a minute returns 429 and stores nothing', async () => {
    const setup = await testApp();
    for (let count = 1; count <= 5; count++) {
      expect((await upload(setup, pdf)).statusCode).toBe(201);
    }
    const before = stored(setup);
    const response = await upload(setup, pdf);
    expect(response.statusCode).toBe(429);
    expect(response.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(stored(setup)).toEqual(before);
  });

  test('a new upload replaces the old file', async () => {
    const setup = await testApp();
    await upload(setup, pdf);
    const [first] = stored(setup);
    await upload(setup, Buffer.from('%PDF-2.0 second'));
    expect(stored(setup)).toHaveLength(1);
    expect(stored(setup)[0]).not.toBe(first);
    expect((await get(setup)).body).toBe('%PDF-2.0 second');
  });

  test.each([
    ['application/pdf', 'renamed text file'],
    ['text/plain', 'renamed text file'],
    ['application/pdf', ' %PDF-1.7 not at the start'],
    ['application/pdf', '%PDF'],
    ['application/pdf', ''],
  ])('refuses a non-PDF sent as %s: %j', async (type, body) => {
    const setup = await testApp();
    const response = await upload(setup, Buffer.from(body), {
      'content-type': type,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'NOT_A_PDF' } });
    expect(stored(setup)).toEqual([]);
  });

  test('accepts exactly 5 MB and refuses one byte more with 413', async () => {
    const setup = await testApp();
    const exact = Buffer.alloc(5 * 1024 * 1024);
    exact.write('%PDF-');
    expect((await upload(setup, exact)).statusCode).toBe(201);
    const tooBig = await upload(
      setup,
      Buffer.concat([exact, Buffer.from('x')]),
    );
    expect(tooBig.statusCode).toBe(413);
    expect(tooBig.json()).toMatchObject({ success: false, data: null });
    expect(stored(setup)).toHaveLength(1);
  });

  test('answers 413 only after the whole upload is read, so proxies relay it', async () => {
    const { app, headers } = await testApp();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const result = await new Promise((resolve, reject) => {
      const upload = request(
        {
          port,
          host: '127.0.0.1',
          method: 'POST',
          path: cvUrl,
          headers: {
            ...headers,
            'content-type': 'application/pdf',
            'content-length': 6 * 1024 * 1024,
          },
        },
        (response) => {
          response.resume();
          resolve([response.statusCode, upload.writableFinished]);
        },
      );
      upload.on('error', reject);
      upload.write(Buffer.alloc(1024));
      setTimeout(() => upload.end(Buffer.alloc(6 * 1024 * 1024 - 1024)), 200);
    });
    expect(result).toEqual([413, true]);
  });

  test.each(['..%2F..%2Fevil.pdf', '..%5C..%5Cevil.pdf', 'C:%5Cevil.pdf'])(
    'file name %s never reaches the disk path',
    async (name) => {
      const setup = await testApp();
      const response = await upload(setup, pdf, { 'x-file-name': name });
      expect(response.json()).toMatchObject({
        data: { cv_file_name: 'evil.pdf' },
      });
      expect(stored(setup)).toEqual([
        expect.stringMatching(/^[0-9a-f-]{36}\.pdf$/),
      ]);
    },
  );

  test.each(['', '%E0%A4%A', '..%2F'])(
    'refuses file name %j with 400',
    async (name) => {
      const setup = await testApp();
      const response = await upload(setup, pdf, { 'x-file-name': name });
      expect(response.statusCode).toBe(400);
      expect(stored(setup)).toEqual([]);
    },
  );

  test('GET returns 404 when there is no CV or its file is gone', async () => {
    const setup = await testApp();
    expect((await get(setup)).statusCode).toBe(404);
    setup.db.$client.exec(
      "UPDATE candidate_profile SET cv_stored_name = 'gone.pdf', cv_file_name = 'a.pdf'",
    );
    expect((await get(setup)).statusCode).toBe(404);
  });

  test.each(['../secret.pdf', '..\\secret.pdf', '..', ''])(
    'a stored name of %j cannot leave the CV folder or delete outside it',
    async (name) => {
      const setup = await testApp();
      const secret = path.join(setup.dataDir, 'secret.pdf');
      writeFileSync(secret, 'SECRET');
      setup.db.$client
        .prepare(
          "UPDATE candidate_profile SET cv_stored_name = ?, cv_file_name = 'a.pdf'",
        )
        .run(name);
      const response = await get(setup);
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain('SECRET');

      expect((await upload(setup, pdf)).statusCode).toBe(201);
      expect(readFileSync(secret, 'utf8')).toBe('SECRET');
    },
  );
});
