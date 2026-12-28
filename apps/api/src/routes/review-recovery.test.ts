import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import {
  applications,
  candidateProfile,
  qaSnippets,
  runSteps,
} from '../db/schema.ts';
import {
  decide,
  field,
  fieldsOf,
  formTab,
  goodPicks,
  only,
  post,
  prepare,
  rows,
  runStatus,
  setUp,
  startRun,
  waitForRun,
} from './review-setup.ts';

vi.setConfig({ testTimeout: 30_000 });

test('a closed browser loses the form, and Fill again brings it back', async () => {
  const setup = await prepare([9]);
  const oldImage = only(setup).reviewScreenshotName;
  await (await formTab(setup)).context().close();
  expect((await decide(setup, 'approve_submit')).error?.code).toBe(
    'FORM_STALE',
  );
  expect(only(setup).status).toBe('draft');
  expect((await decide(setup, 'approve_submit')).error?.code).toBe(
    'NOT_IN_REVIEW',
  );

  expect((await decide(setup, 'refill')).status).toBe(200);
  expect(field(setup, 'CV')).toMatchObject({ value: 'Demo Applicant CV.pdf' });
  expect(only(setup).reviewScreenshotName).not.toBe(oldImage);
  expect(readdirSync(path.join(setup.dataDir, 'screenshots'))).toHaveLength(1);
  expect(setup.site.writes).toEqual([]);
  expect((await decide(setup, 'approve_submit')).status).toBe(200);
  expect(setup.site.writes).toHaveLength(1);
});

test('a refused submission stays in review with the reason, and can be sent again', async () => {
  const setup = await prepare([9]);
  setup.site.state.refusal = 'This job is closed.';
  const result = await decide(setup, 'approve_submit');
  expect(result).toMatchObject({
    status: 502,
    error: { code: 'SUBMIT_FAILED' },
  });
  expect(only(setup)).toMatchObject({
    status: 'needs_review',
    approvalNonce: null,
    reviewError:
      'The portal did not accept the application (422). This job is closed.',
  });

  setup.site.state.refusal = undefined;
  expect((await decide(setup, 'approve_submit')).status).toBe(200);
  expect(setup.site.received).toHaveLength(1);
});

test('a redirect that would send the form again is not followed', async () => {
  const setup = await prepare([9]);
  setup.site.state.redirect = 307;
  expect((await decide(setup, 'approve_submit')).status).toBe(502);
  expect(setup.site.writes).toEqual(['POST /jobs/9/apply']);
});

test('one form that does not load fails only that job', async () => {
  const setup = await setUp([9, 10]);
  setup.site.state.broken = '/jobs/9/apply';
  const id = await startRun(setup);
  await waitForRun(setup, id, 'completed');
  expect(rows(setup).map((row) => row.status)).toEqual([
    'failed',
    'needs_review',
  ]);
});

test('skip closes the form, and delete removes the screenshot', async () => {
  const setup = await prepare([9]);
  const tab = await formTab(setup);
  expect(await decide(setup, 'skip')).toMatchObject({
    data: { status: 'skipped' },
  });
  expect(tab.isClosed()).toBe(true);
  const { id, reviewScreenshotName } = only(setup);
  const file = path.join(setup.dataDir, 'screenshots', reviewScreenshotName!);
  expect(existsSync(file)).toBe(true);
  const { app, headers } = setup;
  const url = `/api/v1/applications/${id}`;
  await app.inject({ method: 'DELETE', url, headers });
  expect(existsSync(file)).toBe(false);
  expect((await decide(setup, 'skip', id)).status).toBe(404);
});

test('a job already in review or applied is not prepared twice', async () => {
  const setup = await prepare([9, 9]);
  expect(rows(setup)).toHaveLength(1);
  const steps = setup.db.select().from(runSteps).all();
  expect(steps.map((step) => step.actionType)).toContain('duplicate_skip');
});

test('after a restart, forms in review become drafts to fill again', async () => {
  const setup = await prepare([9]);
  const { id } = only(setup);
  const values = { ...only(setup), status: 'needs_review' as const };
  setup.db
    .insert(applications)
    .values({
      ...values,
      id: crypto.randomUUID(),
      normalizedUrl: 'http://127.0.0.1/other',
      approvalNonce: 'interrupted',
    })
    .run();
  const { FormReview } = await import('../services/form-review.ts');
  new FormReview(
    setup.db,
    setup.browser,
    undefined,
    setup.dataDir,
    undefined as never,
    setup.app.log,
  ).recover();
  const [lost, unsure] = rows(setup);
  expect(lost).toMatchObject({ id, status: 'draft' });
  expect(lost.reviewError).toContain('lost');
  expect(unsure).toMatchObject({ status: 'draft', approvalNonce: null });
  expect(unsure.reviewError).toContain('may have received it');

  // The warning outlives a new fill, so a job is not applied to twice.
  setup.db
    .update(applications)
    .set({ reviewError: unsure.reviewError })
    .where(eq(applications.id, id))
    .run();
  expect((await decide(setup, 'refill', id)).status).toBe(200);
  expect(only(setup).reviewError).toContain('may have received it');
});

test('an empty profile leaves every field empty and flagged', async () => {
  const setup = await setUp([9]);
  setup.db
    .update(candidateProfile)
    .set({
      fullName: '',
      email: '',
      phone: '',
      preferredSetup: '',
      cvStoredName: null,
    })
    .run();
  setup.db.delete(qaSnippets).run();
  const id = await startRun(setup);
  await waitForRun(setup, id, 'completed');
  expect(fieldsOf(setup).every((f) => !f.value && f.flag === 'no_answer')).toBe(
    true,
  );
});
test('a sign-in page before a form waits for the user, then the form is filled', async () => {
  let walls = 1;
  const setup = await setUp([9, 9], goodPicks, {
    onJob: (site) => {
      if (walls-- > 0) site.state.wall = '/login';
    },
  });
  const id = await startRun(setup);
  await waitForRun(setup, id, 'waiting_for_user');
  expect((await runStatus(setup, id)).pause_reason).toContain('sign in');
  expect(only(setup).status).toBe('draft');
  expect(setup.claude.formPrompts).toEqual([]);

  setup.site.state.wall = undefined;
  await post(setup, `/runs/${id}/control`, { action: 'resume' });
  await waitForRun(setup, id, 'completed');
  expect(rows(setup)).toMatchObject([{ status: 'needs_review' }]);
});

test('stop ends a run within 3 s while a form is open, and closes the form', async () => {
  const setup = await setUp([9], goodPicks, { hangsOnForm: true });
  const id = await startRun(setup);
  await vi.waitFor(
    () => expect(setup.claude.formPrompts).toHaveLength(1),
    10_000,
  );
  const tab = await formTab(setup);
  const startedAt = Date.now();
  await post(setup, `/runs/${id}/control`, { action: 'stop' });
  expect(Date.now() - startedAt).toBeLessThan(3000);
  expect((await runStatus(setup, id)).status).toBe('aborted');
  expect(tab.isClosed()).toBe(true);
  expect(only(setup).status).toBe('draft');
  expect(setup.site.writes).toEqual([]);
});
