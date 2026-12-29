import type {
  Application,
  JobPage,
  SyncResult,
  WatchedCompany,
} from '@jobpilot/shared';
import { expect, test } from 'vitest';
import { candidateProfile, discoveredJobs } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import type { FetchJson } from '../services/fetch-json.ts';
import { testApp } from '../test-app.ts';

const opening = (id: number, values: object = {}) => ({
  id,
  title: 'Software Intern',
  absolute_url: `https://job-boards.greenhouse.io/mayon/jobs/${id}`,
  company_name: 'Mayon Labs',
  location: { name: 'Manila' },
  content: 'React',
  first_published: '2026-12-16T00:00:00Z',
  ...values,
});

async function setUp(feeds: Record<string, unknown> = {}) {
  const links: string[] = [];
  const fetchJson: FetchJson = (link) => {
    links.push(link);
    const name = Object.keys(feeds).find((slug) => link.includes(`/${slug}`));
    const feed = name === undefined ? undefined : feeds[name];
    return feed === undefined
      ? Promise.reject(new AppError(502, 'FEED_FAILED', 'No such board.'))
      : Promise.resolve(feed);
  };
  const setup = await testApp({}, undefined, undefined, fetchJson);
  const send = (
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    payload?: object,
  ) =>
    setup.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: setup.headers,
      payload,
    });
  const watch = async (slug: string, source = 'greenhouse') => {
    const response = await send('POST', '/watchlist', { source, slug });
    expect(response.statusCode).toBe(201);
    return response.json<{ data: WatchedCompany[] }>().data;
  };
  const sync = async () => {
    const response = await send('POST', '/jobs/sync');
    expect(response.statusCode).toBe(200);
    return response.json<{ data: SyncResult }>().data;
  };
  const list = async (query = '') => {
    const response = await send('GET', `/jobs${query}`);
    expect(response.statusCode).toBe(200);
    return response.json<{ data: JobPage }>().data;
  };
  const ids = async (query = '') =>
    (await list(query)).items.map(({ url }) => Number(url.split('/').at(-1)));
  return { ...setup, feeds, links, send, watch, sync, list, ids };
}

test('adds, lists and removes watched companies', async () => {
  const { watch, send } = await setUp();
  await watch('gitlab');
  // The same name on another job board is another company.
  const [first, second] = await watch('gitlab', 'lever');
  expect(second).toMatchObject({
    source: 'lever',
    slug: 'gitlab',
    last_synced_at: null,
    job_count: 0,
  });
  const again = { source: 'greenhouse', slug: 'GitLab' };
  expect((await send('POST', '/watchlist', again)).statusCode).toBe(409);
  const removed = await send('DELETE', `/watchlist/${first.id}`);
  expect(removed.json()).toMatchObject({ data: [{ id: second.id }] });
  expect((await send('DELETE', `/watchlist/${first.id}`)).statusCode).toBe(404);
});

test.each([
  { source: 'greenhouse', slug: '' },
  { source: 'greenhouse', slug: '../x' },
  { source: 'greenhouse', slug: 'a/b' },
  { source: 'greenhouse', slug: 'a?b' },
  { source: 'greenhouse', slug: 'https://127.0.0.1' },
  { source: 'linkedin', slug: 'a' },
  { source: 'greenhouse', slug: 'a', url: 'http://127.0.0.1' },
])('refuses to watch %j', async (payload) => {
  const { send } = await setUp();
  expect((await send('POST', '/watchlist', payload)).statusCode).toBe(400);
});

test('the watchlist has a limit', async () => {
  const { watch, send } = await setUp();
  for (let i = 0; i < 30; i += 1) await watch(`c${i}`);
  const payload = { source: 'greenhouse', slug: 'one-more' };
  expect((await send('POST', '/watchlist', payload)).statusCode).toBe(409);
});

test('syncing twice keeps one row per opening and drops closed ones', async () => {
  const { watch, sync, list, feeds, links, db } = await setUp({
    mayon: { jobs: [opening(1), opening(2), opening(2)] },
  });
  await watch('mayon');
  expect(await sync()).toEqual({ added: 2, updated: 0, removed: 0, failed: 0 });
  expect(links).toEqual([
    'https://boards-api.greenhouse.io/v1/boards/mayon/jobs?content=true',
  ]);
  feeds.mayon = { jobs: [opening(2, { title: 'AI Intern' }), opening(3)] };
  expect(await sync()).toEqual({ added: 1, updated: 1, removed: 1, failed: 0 });
  const { items, stored } = await list();
  expect(stored).toBe(2);
  expect(items.map(({ title }) => title).sort()).toEqual([
    'AI Intern',
    'Software Intern',
  ]);
  expect(db.select().from(discoveredJobs).all()).toHaveLength(2);
});

test('one failed company keeps its openings and does not stop the others', async () => {
  const { watch, sync, list, feeds, send } = await setUp({
    mayon: { jobs: [opening(1)] },
    taal: { jobs: [opening(9)] },
  });
  await watch('mayon');
  await watch('taal');
  await sync();
  delete feeds.mayon;
  expect(await sync()).toMatchObject({ updated: 1, removed: 0, failed: 1 });
  expect((await list()).stored).toBe(2);
  const { data } = (await send('GET', '/watchlist')).json<{
    data: WatchedCompany[];
  }>();
  expect(data).toMatchObject([
    { slug: 'mayon', last_error: 'No such board.', job_count: 1 },
    { slug: 'taal', last_error: null, job_count: 1 },
  ]);
  await send('DELETE', `/watchlist/${data[0].id}`);
  expect((await list()).stored).toBe(1);
});

test('syncs one at a time and at most 5 times a minute', async () => {
  const { watch, send } = await setUp({ mayon: { jobs: [] } });
  await watch('mayon');
  const codes = await Promise.all(
    [1, 2].map(async () => (await send('POST', '/jobs/sync')).statusCode),
  );
  expect(codes.sort()).toEqual([200, 409]);
  for (let i = 0; i < 3; i += 1) await send('POST', '/jobs/sync');
  expect((await send('POST', '/jobs/sync')).statusCode).toBe(429);
});

test('filters by keyword, place and score, best match first', async () => {
  const { watch, sync, ids, db, list, send } = await setUp({
    mayon: {
      jobs: [
        opening(1, { title: 'Senior Accountant', content: '' }),
        opening(2, { location: { name: 'Remote, US' } }),
        opening(3, { content: 'React and TypeScript' }),
      ],
    },
  });
  db.update(candidateProfile)
    .set({ skillsJson: '["React","TypeScript"]' })
    .run();
  await watch('mayon');
  await sync();
  expect(await ids()).toEqual([3, 2, 1]);
  expect((await list()).items[0]).toMatchObject({
    score: 100,
    matched_skills: ['React', 'TypeScript'],
    is_saved: false,
  });
  expect(await ids('?keywords=intern,typescript')).toEqual([3]);
  expect(await ids('?places=philippines')).toEqual([3, 1]);
  expect(await ids('?places=philippines,remote&min_score=50')).toEqual([3, 2]);
  expect(await ids('?page=2&page_size=2')).toEqual([1]);
  for (const query of ['keywords=sales', 'places=mars', 'min_score=101']) {
    expect((await send('GET', `/jobs?${query}`)).statusCode).toBe(400);
  }
});

test('a found opening is saved in the tracker once, and stays when it closes', async () => {
  const { watch, sync, list, send, feeds } = await setUp({
    mayon: { jobs: [opening(1)] },
  });
  await watch('mayon');
  await sync();
  const [job] = (await list()).items;
  const payload = {
    portal: job.source,
    external_url: job.url,
    company: job.company,
    job_title: job.title,
    job_description: job.description,
  };
  const saved = await send('POST', '/applications', payload);
  expect(saved.statusCode).toBe(201);
  expect(saved.json<{ data: Application }>().data).toMatchObject({
    ...payload,
    status: 'found',
    is_manual: true,
  });
  expect((await send('POST', '/applications', payload)).statusCode).toBe(409);
  expect((await list()).items).toMatchObject([{ is_saved: true }]);
  feeds.mayon = { jobs: [] };
  await sync();
  expect((await list()).stored).toBe(0);
  expect((await send('GET', '/applications')).json()).toMatchObject({
    data: { total: 1 },
  });
});

test.each(['greenhouse', 'lever', 'ashby'])(
  'the agent never opens %s',
  async (portal) => {
    const { send, browser } = await setUp();
    const launch = await send('POST', '/browser/launch', { portal });
    expect(launch.json()).toMatchObject({
      error: { code: 'PORTAL_NOT_AUTOMATED' },
    });
    const run = { goal_prompt: 'x', mode: 'prepare', portals: [portal] };
    expect((await send('POST', '/runs', run)).json()).toMatchObject({
      error: { code: 'PORTAL_NOT_AUTOMATED' },
    });
    expect(browser.state()).toBe('closed');
  },
);

test('needs the token', async () => {
  const { app, headers } = await setUp();
  for (const url of ['/api/v1/jobs', '/api/v1/watchlist']) {
    const response = await app.inject({ url, headers: { host: headers.host } });
    expect(response.statusCode).toBe(401);
  }
});
