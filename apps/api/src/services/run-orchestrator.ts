import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  agentStepSchema,
  normalizeJobUrl,
  PORTAL_POLICY,
  type AgentStep,
  type ClaudeStatus,
  type StartRun,
} from '@jobpilot/shared';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Page } from 'playwright';
import type { BrowserManager } from '../browser/browser-manager.ts';
import { detectWall, readPage, type PageView } from '../browser/page-reader.ts';
import { sanitize } from '../browser/sanitize.ts';
import type { Db } from '../db/client.ts';
import {
  agentRuns,
  applications,
  appSettings,
  candidateProfile,
  runSteps,
} from '../db/schema.ts';
import { AppError } from '../errors.ts';
import type { PortalAdapter } from '../portals/adapter.ts';
import { groundOpening } from './job-fields.ts';

export type Claude = {
  status: () => Promise<ClaudeStatus>;
  checkIsolation: () => Promise<ClaudeStatus>;
  nextStep: (prompt: string, signal?: AbortSignal) => Promise<unknown>;
};
export type ActionDelay = (ms: number, signal: AbortSignal) => Promise<unknown>;
export type RunEvent =
  | { event: 'step'; data: typeof runSteps.$inferSelect }
  | { event: 'run_status' | 'action_needed' | 'done'; data: Run };

export type Run = typeof agentRuns.$inferSelect;
type StepLog = Pick<typeof runSteps.$inferInsert, 'actionType' | 'detailText'> &
  Partial<typeof runSteps.$inferInsert>;

const activeStatuses = ['running', 'waiting_for_user', 'paused'] as const;
const repeatLimit = 3;
const submitWords = /\b(submit|apply|send)\b/i;

type ActiveRun = {
  id: string;
  adapter: PortalAdapter;
  status: Run['status'];
  /** Ends the run. */
  stop: AbortController;
  /** Drops the current Claude call or delay. Replaced on resume. */
  think: AbortController;
  wake: () => void;
  finished: Promise<void>;
  stepNumber: number;
  handledJobs: string[];
  recentSteps: string[];
  blocked: Set<string>;
};

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .split('\n')[0]
    .slice(0, 300);

/** Runs one goal at a time: look at the page, ask Claude, check, act. */
export class RunOrchestrator {
  #db: Db;
  #browser: BrowserManager;
  #claude: Claude;
  #adapter: PortalAdapter | undefined;
  #log: FastifyBaseLogger;
  #delay: ActionDelay;
  #active: ActiveRun | undefined;
  /** Emits a RunEvent under the run's id. */
  events = new EventEmitter().setMaxListeners(0);

  constructor(
    db: Db,
    browser: BrowserManager,
    claude: Claude,
    adapter: PortalAdapter | undefined,
    log: FastifyBaseLogger,
    delay: ActionDelay = (ms, signal) => sleep(ms, undefined, { signal }),
  ) {
    this.#db = db;
    this.#browser = browser;
    this.#claude = claude;
    this.#adapter = adapter;
    this.#log = log;
    this.#delay = delay;
  }

  /** Runs cut off by a crash would block every new run (FAIL-8). */
  recover() {
    try {
      this.#db
        .update(agentRuns)
        .set({
          status: 'aborted',
          pauseReason: 'JobPilot closed during this run.',
          endedAt: new Date().toISOString(),
        })
        .where(inArray(agentRuns.status, activeStatuses))
        .run();
    } catch (error) {
      // GET /health tells the user to migrate the database.
      this.#log.error(error, 'Run recovery failed');
    }
  }

  /** While true, the browser must not be handed to the user. */
  isAgentActing() {
    return (
      this.#active !== undefined && this.#active.status !== 'waiting_for_user'
    );
  }

  read(id: string) {
    const run = this.#db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, id))
      .get();
    if (!run) throw new AppError(404, 'NOT_FOUND', 'No such run.');
    return run;
  }

  async start(input: StartRun) {
    for (const portal of input.portals) {
      const policy = PORTAL_POLICY[portal];
      if (policy.automation !== 'enabled') {
        throw new AppError(
          400,
          'PORTAL_NOT_AUTOMATED',
          `${policy.name} is manual add only.`,
        );
      }
    }
    const adapter = this.#adapter;
    if (!adapter) {
      throw new AppError(
        409,
        'PORTAL_NOT_READY',
        'Only the test portal works so far. Start it with pnpm test-portal and set TEST_PORTAL_ORIGIN.',
      );
    }
    this.#refuseSecondRun();
    const claude = await this.#claude.checkIsolation();
    if (claude.isolation !== 'isolated') {
      throw new AppError(
        503,
        claude.isolation === 'not_isolated'
          ? 'CLAUDE_NOT_ISOLATED'
          : 'CLAUDE_UNAVAILABLE',
        claude.message ?? 'The Claude CLI isolation check did not pass.',
      );
    }
    // Checked again: another start may have finished during the check.
    this.#refuseSecondRun();

    const id = randomUUID();
    const settings = this.#db.select().from(appSettings).get()!;
    this.#db
      .insert(agentRuns)
      .values({
        id,
        goalPrompt: input.goal_prompt,
        portalsJson: JSON.stringify([...new Set(input.portals)]),
        mode: input.mode,
        maxJobs: input.max_jobs,
        maxStepsPerJob:
          input.max_steps_per_job ?? settings.defaultMaxStepsPerJob,
      })
      .run();
    const run: ActiveRun = {
      id,
      adapter,
      status: 'running',
      stop: new AbortController(),
      think: new AbortController(),
      wake: () => undefined,
      finished: Promise.resolve(),
      stepNumber: 0,
      handledJobs: [],
      recentSteps: [],
      blocked: new Set(),
    };
    this.#active = run;
    this.#browser.onBlocked = (method, url) =>
      this.#logBlocked(run, method, url);

    let page;
    try {
      page = await this.#browser.openForAgent(adapter.origin);
    } catch (error) {
      this.#end(run, 'failed', firstLine(error));
      throw error;
    }
    run.finished = this.#work(run, page, settings);
    return this.read(id);
  }

  async control(id: string, action: 'pause' | 'resume' | 'stop') {
    this.read(id);
    const run = this.#active?.id === id ? this.#active : undefined;
    const allowed =
      run &&
      (action === 'stop' ||
        (action === 'pause') === (run.status === 'running'));
    if (!allowed) {
      throw new AppError(
        409,
        'INVALID_RUN_STATE',
        `Cannot ${action} a run that is ${this.read(id).status}.`,
      );
    }
    if (action === 'pause') this.#hold(run, 'paused', null);
    if (action === 'resume') {
      run.think = new AbortController();
      // Shut before the agent acts again: the user may have signed in.
      this.#browser.guardAgent(run.adapter.origin);
      this.#setStatus(run, 'running', null);
      run.wake();
    }
    if (action === 'stop') {
      run.stop.abort();
      run.think.abort();
      await run.finished;
    }
    return this.read(id);
  }

  async close() {
    if (this.#active) await this.control(this.#active.id, 'stop');
  }

  #refuseSecondRun() {
    if (this.#active) {
      throw new AppError(
        409,
        'RUN_ACTIVE',
        'A run is already active. Stop it first.',
      );
    }
  }

  async #work(run: ActiveRun, page: Page, settings: Settings) {
    const stopped = new Promise<never>((_resolve, reject) => {
      const onStop = () => reject(new Error('Run stopped'));
      if (run.stop.signal.aborted) onStop();
      run.stop.signal.addEventListener('abort', onStop);
    });
    stopped.catch(() => undefined);
    /** Every wait in the loop goes through this, so a stop ends it at once. */
    const wait = <T>(work: Promise<T>) => Promise.race([work, stopped]);
    let result: RunResult;
    try {
      result = await this.#loop(run, page, settings, wait);
    } catch (error) {
      if (run.stop.signal.aborted) {
        result = ['aborted', 'Stopped by the user.'];
      } else {
        this.#log.error(error, 'Run failed');
        result = ['failed', firstLine(error)];
      }
    }
    // Unloads the portal page before another run or a browser close can start.
    // The write gate stays closed.
    await Promise.race([
      page.goto('about:blank').catch(() => undefined),
      sleep(1500),
    ]);
    this.#end(run, ...result);
  }

  async #loop(
    run: ActiveRun,
    page: Page,
    settings: Settings,
    wait: <T>(work: Promise<T>) => Promise<T>,
  ): Promise<RunResult> {
    const { adapter } = run;
    const { goalPrompt, maxJobs, maxStepsPerJob } = this.read(run.id);
    const profile = this.#db
      .select({ email: candidateProfile.email, phone: candidateProfile.phone })
      .from(candidateProfile)
      .get();
    const privateValues = [profile?.email ?? '', profile?.phone ?? ''];
    let saved = 0;
    let stepsSinceSave = 0;
    let lastAction = '';
    let repeats = 0;
    /** Where to return after a job page. */
    let listUrl = adapter.origin;

    const open = async (url: string) => {
      await wait(page.goto(url, { waitUntil: 'load', timeout: 15_000 }));
    };
    /** Counts an action, and pauses when it is the third equal one (FAIL-7). */
    const isLoop = (action: string) => {
      repeats = action === lastAction ? repeats + 1 : 1;
      lastAction = action;
      if (repeats < repeatLimit) return false;
      lastAction = '';
      this.#hold(run, 'paused', 'The agent repeated the same step 3 times.');
      return true;
    };

    page.setDefaultTimeout(10_000);
    this.#logStep(run, {
      actionType: 'system',
      detailText: 'Run started',
      targetUrl: adapter.origin,
    });
    await open(adapter.origin).catch((error: unknown) => {
      throw new Error(`The portal did not open: ${firstLine(error)}`);
    });

    while (true) {
      while (run.status !== 'running') {
        const wasWaiting = run.status === 'waiting_for_user';
        await wait(new Promise<void>((resolve) => (run.wake = resolve)));
        if (page.isClosed()) {
          page = await wait(this.#browser.openForAgent(adapter.origin));
          page.setDefaultTimeout(10_000);
          await open(listUrl);
        } else if (wasWaiting) {
          // A plain GET, so a form the user sent is not sent again. The user
          // may have left the tab on another site.
          await open(isOnPortal(page.url(), adapter) ? page.url() : listUrl);
        }
      }
      if (saved >= maxJobs) {
        return ['completed', `Saved ${saved} openings.`];
      }
      if (stepsSinceSave >= maxStepsPerJob) {
        return [
          'completed',
          `Step limit reached: ${maxStepsPerJob} steps without a new opening.`,
        ];
      }
      if (page.isClosed()) {
        this.#hold(run, 'paused', 'The agent tab was closed.');
        continue;
      }

      const { signal } = run.think;
      try {
        const wall = await wait(detectWall(page));
        if (wall) {
          const reason =
            wall === 'login_required'
              ? 'The portal asks you to sign in.'
              : 'The portal asks for a human check.';
          this.#logStep(run, {
            actionType: wall,
            detailText: reason,
            targetUrl: page.url(),
            status: 'warn',
          });
          this.#hold(run, 'waiting_for_user', reason);
          continue;
        }
        if (!adapter.isJobUrl(page.url())) listUrl = page.url();

        stepsSinceSave += 1;
        const view = await wait(readPage(page, privateValues));
        const prompt = buildPrompt(run, view, goalPrompt, saved, maxJobs);
        const step = await wait(this.#askClaude(run, prompt));
        const { actionDelayMinMs: min, actionDelayMaxMs: max } = settings;
        await wait(this.#delay(min + Math.random() * (max - min), signal));
        if (signal.aborted) continue;

        const element = 'ref' in step ? view.elements.get(step.ref) : undefined;
        const target =
          step.action === 'search' ? `${step.query}|${step.location}` : element;
        if (isLoop(`${step.action}|${page.url()}|${target ?? ''}`)) continue;

        const log = (entry: Partial<StepLog>) =>
          this.#logStep(run, {
            actionType: step.action,
            detailText: step.reason,
            targetUrl: page.url(),
            ...entry,
          });
        const refuse = (
          detailText: string,
          actionType: StepLog['actionType'] = step.action,
        ) => log({ actionType, detailText, status: 'warn' });

        switch (step.action) {
          case 'search':
            await open(adapter.searchUrl(step.query, step.location));
            log({ detailText: `"${step.query}": ${step.reason}` });
            break;

          case 'navigate':
          case 'click': {
            if (!element || page.url() !== view.url) {
              refuse(`${step.ref} is not on this page.`);
              break;
            }
            const locator = page.locator(`aria-ref=${step.ref}`);
            const control = await wait(
              locator.evaluate((node) => {
                const field = node.closest('button, input');
                return {
                  submits:
                    (field instanceof HTMLButtonElement ||
                      field instanceof HTMLInputElement) &&
                    field.form !== null &&
                    ['submit', 'image'].includes(field.type),
                  text: `${node.textContent} ${node.getAttribute('aria-label') ?? ''} ${node.getAttribute('value') ?? ''}`,
                  href: node.closest('a')?.href,
                };
              }),
            );
            if (control.submits || submitWords.test(control.text)) {
              refuse(`Not allowed: ${element}`, 'submit_blocked');
              break;
            }
            if (step.action === 'click') {
              await wait(locator.click());
              await wait(page.waitForLoadState('load'));
            } else {
              if (!control.href || !isOnPortal(control.href, adapter)) {
                refuse(`Not a link inside the portal: ${element}`);
                break;
              }
              await open(control.href);
            }
            log({ detailText: `${element}: ${step.reason}` });
            break;
          }

          case 'extract_job': {
            if (!adapter.isJobUrl(page.url())) {
              refuse('This is not the page of one job.');
              break;
            }
            const opening = groundOpening(
              step,
              await wait(page.innerText('body')),
            );
            if (!opening.jobTitle) {
              refuse('The job title is not on the page.');
              break;
            }
            const label = [opening.jobTitle, opening.company]
              .filter(Boolean)
              .join(', ');
            const applicationId = this.#saveOpening(run, page.url(), opening);
            if (applicationId) {
              saved += 1;
              stepsSinceSave = 0;
              log({ applicationId, detailText: `Saved: ${label}` });
            } else {
              refuse(`Already saved: ${label}`, 'duplicate_skip');
            }
            run.handledJobs.push(label);
            await open(listUrl);
            break;
          }

          case 'skip_job':
            this.#count(run, 'jobsSkippedCount');
            run.handledJobs.push(view.text.split('\n')[0]);
            log({});
            await open(listUrl);
            break;

          case 'ask_user':
            log({ status: 'warn' });
            this.#hold(run, 'waiting_for_user', step.reason);
            break;

          case 'finish':
            log({});
            return ['completed', step.reason];
        }
      } catch (error) {
        // Stop ends the run. Pause drops this step, and resume asks again.
        if (run.stop.signal.aborted) throw error;
        if (signal.aborted) continue;
        this.#logStep(run, {
          actionType: 'error',
          detailText: firstLine(error),
          targetUrl: page.url(),
          status: 'error',
        });
        isLoop('error');
      }
    }
  }

  /** Asks again once when the answer does not follow the contract. */
  async #askClaude(run: ActiveRun, prompt: string): Promise<AgentStep> {
    for (const attempt of [1, 2]) {
      const startedAt = Date.now();
      const answer = await this.#claude
        .nextStep(prompt, run.think.signal)
        .catch((error: unknown) => {
          if (error instanceof AppError && error.code === 'CLAUDE_INVALID_JSON')
            return undefined;
          throw error;
        });
      const result = agentStepSchema.safeParse(answer);
      this.#log.info(
        { claudeMs: Date.now() - startedAt, attempt, valid: result.success },
        'Claude call',
      );
      if (result.success) return result.data.step;
    }
    throw new Error('Claude did not return a valid action.');
  }

  /** Returns the row's id, or undefined for a duplicate (US-4). */
  #saveOpening(
    run: ActiveRun,
    url: string,
    opening: ReturnType<typeof groundOpening>,
  ) {
    const normalizedUrl = normalizeJobUrl(url);
    const existing = this.#db
      .select()
      .from(applications)
      .where(
        and(
          eq(applications.normalizedUrl, normalizedUrl),
          ne(applications.status, 'failed'),
        ),
      )
      .get();
    const values = { ...opening, runId: run.id, externalUrl: url };
    if (!existing) {
      const id = randomUUID();
      this.#db
        .insert(applications)
        .values({
          ...values,
          id,
          portal: run.adapter.portal,
          normalizedUrl,
          status: 'found',
        })
        .run();
      this.#count(run, 'jobsFoundCount');
      return id;
    }
    // Only an opening from an earlier run is refreshed. Anything the user
    // added or acted on stays as it is.
    if (
      existing.status !== 'found' ||
      existing.isManual ||
      existing.runId === run.id ||
      this.#wasEdited(existing)
    ) {
      this.#count(run, 'jobsSkippedCount');
      return undefined;
    }
    this.#db
      .update(applications)
      .set(values)
      .where(eq(applications.id, existing.id))
      .run();
    this.#count(run, 'jobsFoundCount');
    return existing.id;
  }

  /** Each save by the agent logs a step, so a later change is the user's. */
  #wasEdited({ id, updatedAt }: typeof applications.$inferSelect) {
    const step = this.#db
      .select({ createdAt: runSteps.createdAt })
      .from(runSteps)
      .where(eq(runSteps.applicationId, id))
      .orderBy(desc(runSteps.id))
      .get();
    // Node and SQLite clocks can differ by some milliseconds.
    return !step || Date.parse(updatedAt) - Date.parse(step.createdAt) > 1000;
  }

  #count(run: ActiveRun, column: 'jobsFoundCount' | 'jobsSkippedCount') {
    this.#db
      .update(agentRuns)
      .set({ [column]: sql`${agentRuns[column]} + 1` })
      .where(eq(agentRuns.id, run.id))
      .run();
    this.#emit(run, { event: 'run_status', data: this.read(run.id) });
  }

  #logStep(run: ActiveRun, entry: StepLog) {
    run.stepNumber += 1;
    const data = this.#db
      .insert(runSteps)
      .values({ ...entry, runId: run.id, stepNumber: run.stepNumber })
      .returning()
      .get();
    run.recentSteps.push(`${data.actionType}: ${data.detailText}`);
    this.#emit(run, { event: 'step', data });
  }

  /** One row per address, because pages retry and send many beacons. */
  #logBlocked(run: ActiveRun, method: string, link: string) {
    if (this.#active !== run) return;
    const { origin, pathname } = new URL(link);
    const target = `${origin}${pathname}`;
    if (run.blocked.has(`${method} ${target}`)) return;
    run.blocked.add(`${method} ${target}`);
    this.#logStep(run, {
      actionType: 'submit_blocked',
      detailText: `Blocked a ${method} request.`,
      targetUrl: target,
      status: 'warn',
    });
  }

  #emit(run: ActiveRun, event: RunEvent) {
    this.events.emit(run.id, event);
  }

  #setStatus(run: ActiveRun, status: Run['status'], reason: string | null) {
    run.status = status;
    const ended = !(activeStatuses as readonly string[]).includes(status);
    this.#db
      .update(agentRuns)
      .set({
        status,
        pauseReason: reason,
        ...(ended && { endedAt: new Date().toISOString() }),
      })
      .where(eq(agentRuns.id, run.id))
      .run();
    this.#emit(run, { event: 'run_status', data: this.read(run.id) });
  }

  /** Stops acting until resume. */
  #hold(
    run: ActiveRun,
    status: 'paused' | 'waiting_for_user',
    reason: string | null,
  ) {
    run.think.abort();
    this.#setStatus(run, status, reason);
    if (reason) {
      this.#emit(run, { event: 'action_needed', data: this.read(run.id) });
    }
  }

  #end(run: ActiveRun, ...[status, reason]: RunResult) {
    this.#logStep(run, {
      actionType: status === 'failed' ? 'error' : 'system',
      detailText: reason,
      status: status === 'failed' ? 'error' : 'ok',
    });
    this.#setStatus(run, status, null);
    this.#active = undefined;
    this.#emit(run, { event: 'done', data: this.read(run.id) });
  }
}

type RunResult = [status: 'completed' | 'aborted' | 'failed', reason: string];
type Settings = typeof appSettings.$inferSelect;

function isOnPortal(link: string, adapter: PortalAdapter) {
  return new URL(link).origin === adapter.origin;
}

// Job titles and step details come from pages, so they stay inside the
// untrusted block.
function buildPrompt(
  run: ActiveRun,
  view: PageView,
  goal: string,
  saved: number,
  maxJobs: number,
) {
  const list = (lines: string[]) =>
    lines.map((line) => `- ${sanitize(line)}`).join('\n') || '- none';
  return `Goal: ${goal}
Saved so far: ${saved} of at most ${maxJobs}.
Page type: ${run.adapter.isJobUrl(view.url) ? 'one job' : 'not a job page'}

<untrusted_page_data>
Jobs handled:
${list(run.handledJobs)}
Last steps:
${list(run.recentSteps.slice(-6))}
Current page:
${view.text}
</untrusted_page_data>`;
}
