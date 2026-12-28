import { afterEach, expect, test, vi } from 'vitest';
import { testApp } from './test-app.ts';

afterEach(() => void vi.useRealTimers());

test('run starts are limited to 60 a minute, and calls without a token do not count', async () => {
  const { app, headers } = await testApp();
  vi.useFakeTimers({ toFake: ['Date'] });
  const start = async (sent: Record<string, string>) =>
    (
      await app.inject({
        method: 'POST',
        url: '/api/v1/runs',
        headers: sent,
        payload: {},
      })
    ).statusCode;
  expect(await start({ host: headers.host })).toBe(401);
  for (let count = 1; count <= 60; count++) {
    expect(await start(headers)).toBe(400);
  }
  expect(await start(headers)).toBe(429);
  vi.setSystemTime(Date.now() + 60_001);
  expect(await start(headers)).toBe(400);
});
