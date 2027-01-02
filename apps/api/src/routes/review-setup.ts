import type { Application, ClaudeStatus } from '@jobpilot/shared';
import { expect, onTestFinished, vi } from 'vitest';
import { applications } from '../db/schema.ts';
import { seedDemo } from '../demo-data.ts';
import { jobs, startTestPortal } from '../portals/test-portal.ts';
import { testApp } from '../test-app.ts';

const reason = 'test';
const refOf = (prompt: string, name: string) =>
  new RegExp(`"${name}[^"]*"[^\\n]*\\[ref=(\\w+)\\]`).exec(prompt)?.[1] ??
  'e99999';

type Hooks = {
  /** Runs when Claude has read a job, just before its form opens. */
  onJob?: (site: Awaited<ReturnType<typeof startTestPortal>>) => void;
  /** Claude never answers about the form. */
  hangsOnForm?: boolean;
};
type Picks = Record<string, [source: string, key: string]>;
/** What a careful Claude picks. Salary has no saved answer. */
export const goodPicks: Picks = {
  'Full name': ['profile', 'full_name'],
  'Email address': ['profile', 'email'],
  'Mobile number': ['profile', 'phone'],
  'Preferred work setup': ['profile', 'preferred_setup'],
  'When can you start': ['qa', '1'],
  CV: ['cv', ''],
};

/** Opens and prepares the given jobs one by one, then finishes. */
export function fakeClaude(
  ids: number[],
  picks: Picks,
  hooks: Hooks,
  site: Parameters<NonNullable<Hooks['onJob']>>[0],
) {
  const steps = [
    ...ids.flatMap((id) => {
      const { title, company, location } = jobs[id - 1];
      const [query] = title.split(' ');
      return [
        () => ({ action: 'search', query, location: '' }),
        (prompt: string) => ({ action: 'navigate', ref: refOf(prompt, title) }),
        () => (
          hooks.onJob?.(site),
          {
            action: 'extract_job',
            job_title: title,
            company,
            location,
            work_setup: '',
            salary: '',
            deadline_text: '',
            eligibility: '',
            required_skills: [],
          }
        ),
      ];
    }),
    () => ({ action: 'finish' }),
  ];
  const formPrompts: string[] = [];
  let calls = 0;
  const status = () =>
    Promise.resolve<ClaudeStatus>({
      status: 'ok',
      version: '2.1.358',
      message: null,
      isolation: 'isolated',
    });
  const nextStep = (
    prompt: string,
    _signal?: AbortSignal,
    question = 'step',
  ) => {
    if (question === 'form' && hooks.hangsOnForm) {
      formPrompts.push(prompt);
      return new Promise<unknown>(() => undefined);
    }
    return Promise.resolve<unknown>(
      question === 'form'
        ? (formPrompts.push(prompt),
          {
            fields: Object.entries(picks).map(([name, [source, key]]) => ({
              ref: refOf(prompt, name),
              source,
              key,
            })),
            reason,
          })
        : {
            step: {
              ...steps[Math.min(calls++, steps.length - 1)](prompt),
              reason,
            },
          },
    );
  };
  return { status, checkIsolation: status, nextStep, formPrompts };
}

export async function setUp(
  ids: number[],
  picks = goodPicks,
  hooks: Hooks = {},
) {
  const site = await startTestPortal();
  onTestFinished(site.close);
  const claude = fakeClaude(ids, picks, hooks, site);
  const setup = await testApp({ TEST_PORTAL_ORIGIN: site.origin }, claude, () =>
    Promise.resolve(),
  );
  seedDemo(setup.db, setup.dataDir);
  return { ...setup, site, claude };
}
type Setup = Awaited<ReturnType<typeof setUp>>;

export const post = ({ app, headers }: Setup, url: string, payload: object) =>
  app.inject({ method: 'POST', url: `/api/v1${url}`, headers, payload });

export async function startRun(setup: Setup) {
  const response = await post(setup, '/runs', {
    goal_prompt: 'Prepare developer applications',
    mode: 'prepare',
    portals: ['kalibrr'],
    max_jobs: 5,
  });
  return response.json<{ data: { id: string } }>().data.id;
}
export const runStatus = async ({ app, headers }: Setup, id: string) =>
  (await app.inject({ url: `/api/v1/runs/${id}`, headers })).json<{
    data: { status: string; jobs_found_count: number; pause_reason: string };
  }>().data;

export const waitForRun = (setup: Setup, id: string, status: string) =>
  vi.waitFor(
    async () => expect((await runStatus(setup, id)).status).toBe(status),
    { timeout: 20_000, interval: 50 },
  );

export async function prepare(ids: number[], picks?: Picks) {
  const setup = await setUp(ids, picks);
  const runId = await startRun(setup);
  await waitForRun(setup, runId, 'completed');
  return { ...setup, runId };
}

export const rows = ({ db }: Setup) => db.select().from(applications).all();
export const only = (setup: Setup) => rows(setup)[0];
export const decide = async (
  setup: Setup,
  action: string,
  id = only(setup).id,
) => {
  const response = await post(setup, `/applications/${id}/decision`, {
    action,
  });
  const body = response.json<{
    data: Application | null;
    error: { code: string; message: string } | null;
  }>();
  return { status: response.statusCode, ...body };
};
export const fieldsOf = (setup: Setup) =>
  JSON.parse(only(setup).filledFieldsJson) as Application['filled_fields'];
export const field = (setup: Setup, label: string) =>
  fieldsOf(setup).find((item) => item.label.startsWith(label));

/** The tab that holds the filled form. */
export async function formTab(setup: Setup) {
  const context = (await setup.browser.open()).context();
  const pages =
    context
      .browser()
      ?.contexts()
      .flatMap((item) => item.pages()) ?? context.pages();
  const page = pages.find((item) => item.url().endsWith('/apply'))!;
  setup.browser.guardAgent(setup.site.origin);
  return page;
}
