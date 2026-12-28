import { expect, test } from 'vitest';
import { testApp } from '../test-app.ts';

const url = '/api/v1/settings';
const settings = {
  default_max_jobs: 5,
  default_max_steps_per_job: 30,
  action_delay_min_ms: 3000,
  action_delay_max_ms: 3000,
  theme: 'light',
  notifications_enabled: false,
};

test('GET returns the defaults', async () => {
  const { app, headers } = await testApp();
  expect((await app.inject({ url, headers })).json()).toMatchObject({
    success: true,
    data: {
      default_max_jobs: 10,
      default_max_steps_per_job: 25,
      action_delay_min_ms: 2000,
      action_delay_max_ms: 6000,
      theme: 'dark',
      notifications_enabled: true,
    },
  });
});

test('PUT saves every field and sets updated_at', async () => {
  const { app, db, headers } = await testApp();
  db.$client.exec("UPDATE app_settings SET updated_at = '2020-01-01'");
  const put = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: settings,
  });
  expect(put.statusCode).toBe(200);
  const { data } = (await app.inject({ url, headers })).json<{
    data: { updated_at: string };
  }>();
  expect(data).toMatchObject(settings);
  expect(data.updated_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  expect(Date.now() - Date.parse(data.updated_at)).toBeLessThan(10_000);
});

test.each([
  { default_max_jobs: 0 },
  { default_max_jobs: 26 },
  { default_max_jobs: 1.5 },
  { default_max_steps_per_job: 4 },
  { default_max_steps_per_job: 51 },
  { action_delay_min_ms: 999 },
  { action_delay_max_ms: 2999 },
  { theme: 'blue' },
  { notifications_enabled: 1 },
  { id: 2 },
])('PUT refuses %j with 400', async (change) => {
  const { app, headers } = await testApp();
  const response = await app.inject({
    method: 'PUT',
    url,
    headers,
    payload: { ...settings, ...change },
  });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({
    success: false,
    error: { code: 'VALIDATION_ERROR' },
  });
});
