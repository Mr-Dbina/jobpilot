import { randomUUID } from 'node:crypto';
import type { Application, ApplicationPage } from '@jobpilot/shared';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { agentRuns, applications, runSteps } from '../db/schema.ts';
import { testApp } from '../test-app.ts';

const url = '/api/v1/applications';
const job = {
  portal: 'linkedin',
  external_url: 'https://www.linkedin.com/jobs/view/1?trk=x',
  company: 'Mayon Labs',
  job_title: 'Software Intern',
};

type Setup = Awaited<ReturnType<typeof testApp>>;

const send = (
  { app, headers }: Setup,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path = '',
  payload?: object,
) => app.inject({ method, url: url + path, headers, payload });

async function add(setup: Setup, changes: object = {}) {
  const response = await send(setup, 'POST', '', {
    ...job,
    external_url: `https://jobs.test/${randomUUID()}`,
    ...changes,
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ data: Application }>().data;
}

async function list(setup: Setup, query = '') {
  const response = await send(setup, 'GET', query);
  expect(response.statusCode).toBe(200);
  return response.json<{ data: ApplicationPage }>().data;
}
const titles = async (setup: Setup, query: string) =>
  (await list(setup, query)).items.map((item) => item.job_title);

test('adds a LinkedIn job by hand and opens no browser', async () => {
  const setup = await testApp();
  const response = await send(setup, 'POST', '', job);
  expect(response.statusCode).toBe(201);
  const { data } = response.json<{ data: Application }>();
  expect(data).toMatchObject({
    ...job,
    status: 'found',
    is_manual: true,
    deadline: null,
    required_skills: [],
  });
  expect(setup.browser.state()).toBe('closed');
  expect((await send(setup, 'GET', `/${data.id}`)).json()).toMatchObject({
    data,
  });
});

test('the same link cannot be added twice', async () => {
  const setup = await testApp();
  await send(setup, 'POST', '', job);
  const again = await send(setup, 'POST', '', {
    ...job,
    external_url: 'https://www.linkedin.com/jobs/view/1/?utm_source=mail',
  });
  expect(again.statusCode).toBe(409);
  expect(again.json()).toMatchObject({ error: { code: 'DUPLICATE_URL' } });
});

test('a failed row cannot come back while its link is saved again', async () => {
  const setup = await testApp();
  const old = await add(setup, { external_url: 'https://jobs.test/1' });
  setup.db.update(applications).set({ status: 'failed' }).run();
  await add(setup, { external_url: 'https://jobs.test/1' });
  const response = await send(setup, 'PATCH', `/${old.id}`, {
    status: 'applied',
  });
  expect(response.statusCode).toBe(409);
});

test.each([
  { external_url: 'javascript:alert(1)' },
  { external_url: 'file:///C:/x' },
  { interview_link: 'data:text/html,x' },
  { company: ' ' },
  { job_title: undefined },
  { portal: 'other' },
  { status: 'needs_review' },
  { deadline: '2027-02-30' },
  { interview_at: 'tomorrow' },
  { approval_nonce: 'x' },
])('refuses to add %j', async (change) => {
  const setup = await testApp();
  const response = await send(setup, 'POST', '', { ...job, ...change });
  expect(response.statusCode).toBe(400);
  expect((await list(setup)).total).toBe(0);
});

test('PATCH changes only the sent fields', async () => {
  const setup = await testApp();
  const { id } = await add(setup, { salary: 'PHP 8,000', notes: 'Call them' });
  const interview = {
    status: 'interview',
    interview_at: '2027-01-12T02:00:00.000Z',
    interview_link: 'https://meet.test/a',
  };
  const response = await send(setup, 'PATCH', `/${id}`, interview);
  expect(response.statusCode).toBe(200);
  expect((await list(setup)).items).toMatchObject([
    { ...interview, salary: 'PHP 8,000', notes: 'Call them', applied_at: null },
  ]);
});

test('the first change to applied is dated', async () => {
  const setup = await testApp();
  const { id } = await add(setup);
  await send(setup, 'PATCH', `/${id}`, { status: 'applied' });
  const [{ applied_at }] = (await list(setup)).items;
  expect(applied_at).toMatch(/^\d{4}-/);
  await send(setup, 'PATCH', `/${id}`, { status: 'offer' });
  await send(setup, 'PATCH', `/${id}`, { status: 'applied' });
  expect((await list(setup)).items).toMatchObject([{ applied_at }]);
});

test.each([
  {},
  { status: 'failed' },
  { external_url: 'https://jobs.test/2' },
  { job_title: '' },
])('PATCH refuses %j', async (change) => {
  const setup = await testApp();
  const { id } = await add(setup);
  const response = await send(setup, 'PATCH', `/${id}`, change);
  expect(response.statusCode).toBe(400);
});

test('DELETE removes the row and keeps the run step', async () => {
  const setup = await testApp();
  const { id } = await add(setup);
  const runId = randomUUID();
  setup.db
    .insert(agentRuns)
    .values({
      id: runId,
      goalPrompt: 'x',
      portalsJson: '[]',
      maxJobs: 1,
      maxStepsPerJob: 5,
    })
    .run();
  setup.db
    .insert(runSteps)
    .values({
      runId,
      applicationId: id,
      stepNumber: 1,
      actionType: 'extract_job',
    })
    .run();
  expect((await send(setup, 'DELETE', `/${id}`)).statusCode).toBe(200);
  expect((await list(setup)).total).toBe(0);
  expect(setup.db.select().from(runSteps).all()).toMatchObject([
    { applicationId: null },
  ]);
  for (const method of ['GET', 'PATCH', 'DELETE'] as const) {
    const payload = method === 'PATCH' ? { notes: '' } : undefined;
    const response = await send(setup, method, `/${id}`, payload);
    expect(response.statusCode).toBe(404);
  }
});

test('searches, filters, sorts and pages', async () => {
  const setup = await testApp();
  await add(setup, {
    job_title: 'b 100% remote',
    company: 'Zeta',
    deadline: '2027-02-01',
  });
  await add(setup, {
    job_title: 'C intern',
    company: 'acme',
    status: 'applied',
    portal: 'kalibrr',
    required_skills: ['React'],
  });
  await add(setup, {
    job_title: 'A intern',
    company: 'Beta',
    deadline: '2027-01-01',
  });

  expect(await titles(setup, '?sort=job_title')).toEqual([
    'A intern',
    'b 100% remote',
    'C intern',
  ]);
  expect(await titles(setup, '?sort=company')).toEqual([
    'C intern',
    'A intern',
    'b 100% remote',
  ]);
  // No deadline comes last.
  expect(await titles(setup, '?sort=deadline')).toEqual([
    'A intern',
    'b 100% remote',
    'C intern',
  ]);
  expect(await titles(setup, '?q=REACT')).toEqual(['C intern']);
  // % and _ are plain characters.
  expect(await titles(setup, '?q=100%25')).toEqual(['b 100% remote']);
  expect(await titles(setup, '?q=_')).toEqual([]);
  expect(await titles(setup, '?status=applied')).toEqual(['C intern']);
  expect(await titles(setup, '?portal=kalibrr')).toEqual(['C intern']);
  expect(await titles(setup, `?run_id=${randomUUID()}`)).toEqual([]);

  const page = await list(setup, '?sort=job_title&page=2&page_size=2');
  expect(page.total).toBe(3);
  expect(page.items.map((item) => item.job_title)).toEqual(['C intern']);
  expect((await send(setup, 'GET', '?sort=notes')).statusCode).toBe(400);
});

test('needs the token and never sends the approval nonce', async () => {
  const setup = await testApp();
  await add(setup);
  setup.db.update(applications).set({ approvalNonce: 'secret-nonce' }).run();
  expect((await send(setup, 'GET')).body).not.toContain('nonce');
  const { host } = setup.headers;
  const response = await setup.app.inject({ url, headers: { host } });
  expect(response.statusCode).toBe(401);
});

test('exports filtered rows as RFC 4180 UTF-8 CSV', async () => {
  const setup = await testApp();
  await add(setup, {
    job_title: 'A, "quoted"',
    company: 'Line\nBreak',
    status: 'applied',
    salary: '=1+1',
    notes: 'first\r\nsecond',
    required_skills: ['React', 'Node'],
  });
  await add(setup, { job_title: 'Other', status: 'found' });

  const response = await send(setup, 'GET', '/export.csv?status=applied');
  expect(response.statusCode).toBe(200);
  expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
  expect(response.headers['content-disposition']).toBe(
    'attachment; filename="jobpilot-applications.csv"',
  );
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response.body).toContain(
    'id,portal,status,company,job_title,location,work_setup,salary,eligibility,deadline,required_skills,external_url,interview_at,interview_link,notes,applied_at,follow_up_on,is_manual,created_at,updated_at\r\n',
  );
  expect(response.body).toContain("'=1+1");
  expect(response.body).toContain('"A, ""quoted"""');
  expect(response.body).toContain('"Line\nBreak"');
  expect(response.body).toContain('"first\r\nsecond"');
  expect(response.body).toContain('React; Node');
  expect(response.body).not.toContain('Other');
  expect(response.body.endsWith('\r\n')).toBe(true);
});

test('neutralises spreadsheet formulas in every text column', async () => {
  const setup = await testApp();
  const row = await add(setup);
  setup.db
    .update(applications)
    .set({
      company: '=1+1',
      jobTitle: '+cmd',
      location: '-2',
      workSetup: '@SUM(A1)',
      salary: '\tcmd',
      eligibility: '\rcmd',
      notes: 'plain',
    })
    .where(eq(applications.id, row.id))
    .run();

  const response = await send(setup, 'GET', '/export.csv');
  expect(response.body).toContain("'=1+1");
  expect(response.body).toContain("'+cmd");
  expect(response.body).toContain("'-2");
  expect(response.body).toContain("'@SUM(A1)");
  expect(response.body).toContain("'\tcmd");
  expect(response.body).toContain('"\'\rcmd"');
  expect(response.body).toContain(',plain,');
});

test('export ignores paging and is guarded by the token', async () => {
  const setup = await testApp();
  await add(setup, { job_title: 'B applied', status: 'applied' });
  await add(setup, { job_title: 'A applied', status: 'applied' });
  await add(setup, { job_title: 'Found row' });
  setup.db.update(applications).set({ approvalNonce: 'secret-nonce' }).run();

  const response = await send(
    setup,
    'GET',
    '/export.csv?status=applied&sort=job_title&page=2&page_size=1',
  );
  expect(response.statusCode).toBe(200);
  expect(response.body.indexOf('A applied')).toBeLessThan(
    response.body.indexOf('B applied'),
  );
  expect(response.body).not.toContain('Found row');
  expect(response.body).not.toContain('secret-nonce');
  expect(response.body).not.toContain('approval_nonce');

  const { host } = setup.headers;
  const denied = await setup.app.inject({
    url: `${url}/export.csv`,
    headers: { host },
  });
  expect(denied.statusCode).toBe(401);
});
