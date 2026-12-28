import { describe, expect, test } from 'vitest';
import { bootHeaders, fetchToken, host, testApp } from './test-app.ts';

const url = '/api/v1/settings';
const code = (response: { json: () => unknown }) =>
  (response.json() as { error: { code: string } | null }).error?.code;

describe('API guard', () => {
  test('allows a GET with a token and no Origin header', async () => {
    const { app, headers } = await testApp();
    expect((await app.inject({ url, headers })).statusCode).toBe(200);
  });

  test.each([
    ['127.0.0.1:5173', 'http://127.0.0.1:5173'],
    ['127.0.0.1:3001', 'http://127.0.0.1:3001'],
  ])('allows Host %s with Origin %s', async (allowedHost, origin) => {
    const { app, headers } = await testApp();
    const response = await app.inject({
      url,
      headers: { ...headers, host: allowedHost, origin },
    });
    expect(response.statusCode).toBe(200);
  });

  test.each([
    'https://evil.example',
    'http://127.0.0.1:9999',
    'https://127.0.0.1:5173',
    'http://127.0.0.1:5173.evil.example',
    'null',
    '',
  ])('refuses Origin %j even with a valid token', async (origin) => {
    const { app, headers } = await testApp();
    const response = await app.inject({ url, headers: { ...headers, origin } });
    expect(response.statusCode).toBe(403);
    expect(code(response)).toBe('ORIGIN_NOT_ALLOWED');
  });

  test.each([
    'evil.example',
    'evil.example:3001',
    '127.0.0.1',
    '127.0.0.1:9999',
    'localhost:3001',
  ])('refuses Host %j even with a valid token', async (foreignHost) => {
    const { app, headers } = await testApp();
    const response = await app.inject({
      url,
      headers: { ...headers, host: foreignHost },
    });
    expect(response.statusCode).toBe(403);
    expect(code(response)).toBe('HOST_NOT_ALLOWED');
  });

  test.each([undefined, '', 'wrong', 'a'.repeat(64)])(
    'refuses token %j with 401',
    async (token) => {
      const { app } = await testApp();
      const response = await app.inject({
        url,
        headers: {
          host,
          ...(token !== undefined && { 'x-local-token': token }),
        },
      });
      expect(response.statusCode).toBe(401);
      expect(code(response)).toBe('INVALID_TOKEN');
    },
  );

  test('every API route needs the token', async () => {
    const { app } = await testApp();
    for (const [method, path] of [
      ['GET', '/profile'],
      ['PUT', '/profile'],
      ['POST', '/profile/cv'],
      ['GET', '/profile/cv'],
      ['GET', '/qa-snippets'],
      ['POST', '/qa-snippets'],
      ['PUT', '/qa-snippets/1'],
      ['DELETE', '/qa-snippets/1'],
      ['GET', '/settings'],
      ['PUT', '/settings'],
      ['POST', '/browser/launch'],
      ['GET', '/browser/status'],
      ['GET', '/runs'],
      ['POST', '/runs'],
      ['GET', '/runs/1'],
      ['POST', '/runs/1/control'],
      ['GET', '/runs/1/events'],
      ['GET', '/applications'],
      ['POST', '/applications'],
      ['GET', '/applications/1'],
      ['PATCH', '/applications/1'],
      ['DELETE', '/applications/1'],
      ['POST', '/applications/1/decision'],
      ['GET', '/applications/1/screenshot'],
    ] as const) {
      const response = await app.inject({
        method,
        url: `/api/v1${path}`,
        headers: { host },
      });
      expect([method, path, response.statusCode]).toEqual([method, path, 401]);
    }
  });

  test('/health needs no token but checks Host and Origin', async () => {
    const { app } = await testApp();
    const get = (headers: Record<string, string>) =>
      app.inject({ url: '/health', headers });
    expect((await get({ host })).statusCode).toBe(200);
    expect((await get({ host: 'evil.example' })).statusCode).toBe(403);
    expect(
      (await get({ host, origin: 'https://evil.example' })).statusCode,
    ).toBe(403);
  });

  test('sends no CORS headers', async () => {
    const { app, headers } = await testApp();
    const response = await app.inject({
      url,
      headers: { ...headers, origin: 'http://127.0.0.1:5173' },
    });
    expect(Object.keys(response.headers).join()).not.toContain(
      'access-control',
    );
  });

  test('unknown routes return the error envelope', async () => {
    const { app, headers } = await testApp();
    const response = await app.inject({ url: '/api/v1/nope', headers });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      success: false,
      data: null,
      error: { code: 'NOT_FOUND' },
    });
  });
});

describe('GET /boot', () => {
  test('gives a same-origin page a 32-byte token that must not be cached', async () => {
    const { app } = await testApp();
    const response = await app.inject({ url: '/boot', headers: bootHeaders });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      data: { token: expect.stringMatching(/^[0-9a-f]{64}$/) as string },
      error: null,
    });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test('each boot has a different token', async () => {
    const tokens = [];
    for (let i = 0; i < 2; i++) {
      tokens.push(await fetchToken((await testApp()).app));
    }
    expect(tokens[0]).not.toBe(tokens[1]);
  });

  test.each([
    ['cross-site page', { 'sec-fetch-site': 'cross-site' }],
    ['same-site page', { 'sec-fetch-site': 'same-site' }],
    ['typed address', { 'sec-fetch-site': 'none' }],
    ['missing Sec-Fetch-Site', { 'sec-fetch-site': undefined }],
    ['foreign Host', { host: 'evil.example' }],
    ['foreign Origin', { origin: 'https://evil.example' }],
  ])('refuses a %s and leaks no token', async (_name, override) => {
    const { app } = await testApp();
    const headers = Object.fromEntries(
      Object.entries({ ...bootHeaders, ...override }).filter(
        ([, value]) => value !== undefined,
      ),
    );
    const response = await app.inject({ url: '/boot', headers });
    expect(response.statusCode).toBe(403);
    expect(response.body).not.toMatch(/[0-9a-f]{64}/);
  });
});
