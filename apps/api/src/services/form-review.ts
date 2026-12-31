import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Decision, FilledField, FormAnswers } from '@jobpilot/shared';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { Page } from 'playwright';
import type { BrowserManager } from '../browser/browser-manager.ts';
import {
  attachFile,
  fieldOfRef,
  fillField,
  pressSubmit,
  readForm,
  type FormField,
} from '../browser/form-page.ts';
import { detectWall } from '../browser/page-reader.ts';
import { containedPath } from '../contained-path.ts';
import type { Db } from '../db/client.ts';
import {
  agentRuns,
  applications,
  candidateProfile,
  qaSnippets,
} from '../db/schema.ts';
import { AppError } from '../errors.ts';
import type { PortalAdapter } from '../portals/adapter.ts';
import type { RunLog, StepLog } from './run-log.ts';

type Row = typeof applications.$inferSelect;
type Source = NonNullable<FilledField['source']>;
type Form = NonNullable<Awaited<ReturnType<typeof readForm>>>;
/** One answer to put into one field. */
type Fill = {
  index: number;
  source: Source;
  /** Set for what the user typed into the form. */
  typed?: string;
};

const mayBeSent = 'The portal may have received it.';

/** How long a page gets to upload a file by itself after it was chosen. */
const uploadWatchMs = 700;

/** Never offer an unfilled one to Claude: it must not answer for the user. */
export function savedAnswers(db: Db) {
  const profile = db.select().from(candidateProfile).get()!;
  const links = JSON.parse(profile.linksJson) as string[];
  const entries: [key: string, label: string, value: string][] = [
    ['full_name', 'Full name', profile.fullName],
    ['email', 'Email', profile.email],
    ['phone', 'Phone', profile.phone],
    ['location', 'Location', profile.location],
    ['summary', 'Summary', profile.summary],
    [
      'skills',
      'Skills',
      (JSON.parse(profile.skillsJson) as string[]).join(', '),
    ],
    ['target_hours', 'Target hours', String(profile.targetHours ?? '')],
    ['preferred_setup', 'Preferred setup', profile.preferredSetup],
    ...links.map((link, index): [string, string, string] => [
      `link_${index + 1}`,
      `Link to ${new URL(link).hostname}`,
      link,
    ]),
  ];
  return {
    profile: entries.filter(([, , value]) => value),
    snippets: db.select().from(qaSnippets).all(),
    cv: profile.cvStoredName
      ? { stored: profile.cvStoredName, name: profile.cvFileName ?? 'cv.pdf' }
      : undefined,
  };
}

/** Fills application forms, and sends one only after the user approves it. */
export class FormReview {
  #db: Db;
  #browser: BrowserManager;
  #adapter: PortalAdapter | undefined;
  #dataDir: string;
  #runLog: RunLog;
  #log: FastifyBaseLogger;
  /** The open tab of each filled form. */
  #tabs = new Map<string, Page>();
  #busy = new Set<string>();

  constructor(
    db: Db,
    browser: BrowserManager,
    adapter: PortalAdapter | undefined,
    dataDir: string,
    runLog: RunLog,
    log: FastifyBaseLogger,
  ) {
    this.#db = db;
    this.#browser = browser;
    this.#adapter = adapter;
    this.#dataDir = dataDir;
    this.#runLog = runLog;
    this.#log = log;
  }

  /** The tabs are gone after a restart, so their rows need a new fill. */
  recover() {
    this.#db
      .update(applications)
      .set({
        status: 'draft',
        approvalNonce: null,
        reviewError: `JobPilot closed while it was sending this application. ${mayBeSent} Check there before you send it again.`,
      })
      .where(isNotNull(applications.approvalNonce))
      .run();
    this.#db
      .update(applications)
      .set({
        status: 'draft',
        reviewError: 'The filled form was lost when JobPilot closed.',
      })
      .where(eq(applications.status, 'needs_review'))
      .run();
  }

  /** Runs one thing at a time per application, so a double click is refused. */
  async exclusive<T>(id: string, work: () => Promise<T>) {
    this.refuseBusy(id);
    this.#busy.add(id);
    try {
      return await work();
    } finally {
      this.#busy.delete(id);
    }
  }

  refuseBusy(id: string) {
    if (this.#busy.has(id)) {
      throw new AppError(
        409,
        'APPLICATION_BUSY',
        'JobPilot is already working on this application.',
      );
    }
  }

  /** Closes the form's tab. Nothing in it is sent. */
  async release(id: string) {
    const page = this.#tabs.get(id);
    this.#tabs.delete(id);
    if (page) await this.#browser.closeTab(page);
  }

  screenshotFile(row: Row) {
    return row.reviewScreenshotName
      ? containedPath(this.#screenshots(), row.reviewScreenshotName)
      : null;
  }

  /** Opens the form of a job in its own tab. */
  async open(id: string, jobUrl: string) {
    const adapter = this.#portal(jobUrl);
    await this.release(id);
    const formUrl = adapter.formUrl(jobUrl);
    const page = await this.#browser.openFormTab(adapter.origin, formUrl);
    page.setDefaultTimeout(10_000);
    this.#tabs.set(id, page);
    await page.goto(formUrl, {
      waitUntil: 'load',
      timeout: 15_000,
    });
    return page;
  }

  /** Fills the open form with the answers Claude picked. */
  async fill(id: string, answers: FormAnswers['fields']) {
    const page = this.#tab(id);
    const fills: Fill[] = [];
    for (const { ref, source, key } of answers) {
      const index = await fieldOfRef(page, ref).catch(() => -1);
      if (index < 0 || fills.some((fill) => fill.index === index)) continue;
      fills.push({ index, source: { kind: source, key, label: '' } });
    }
    await this.#fillAndCapture(id, page, fills);
  }

  async decide(id: string, action: Decision) {
    if (action === 'focus_browser') {
      const row = this.#read(id);
      this.#requireReview(row);
      await (await this.#openTab(row)).bringToFront();
      return row;
    }
    return this.exclusive(id, async () => {
      const row = this.#read(id);
      if (action === 'approve_submit') await this.#approve(row);
      if (action === 'refill') await this.#refill(row);
      if (action === 'skip') {
        this.#requireReview(row, 'draft');
        await this.release(id);
        this.#save(id, { status: 'skipped', reviewError: null });
        this.#step(row, { actionType: 'skip_job', detailText: 'Skipped' });
      }
      return this.#read(id);
    });
  }

  async #approve(row: Row) {
    const { id } = row;
    this.#requireReview(row);
    const adapter = this.#portal(row.externalUrl);
    const page = await this.#openTab(row);
    const form = await readForm(page, adapter.form);
    if (!form) return this.#lose(row);
    if (describe(form.target) !== row.formTarget) {
      return this.#lose(
        row,
        'FORM_TARGET_CHANGED',
        `The page changed where the form goes, from ${row.formTarget} to ${describe(form.target)}. Nothing was sent.`,
      );
    }
    const reviewed = JSON.parse(row.filledFieldsJson) as FilledField[];
    if (!isSame(reviewed, form.fields)) {
      await this.#capture(id, page, form, (field) => {
        const before = reviewed.find((old) => isSame([old], [field]));
        if (before) return before;
        return {
          ...field,
          source: field.value
            ? { kind: 'browser', key: '', label: 'Typed in the browser' }
            : null,
          flag: field.value ? null : 'no_answer',
        };
      });
      throw new AppError(
        409,
        'FORM_CHANGED',
        'The form changed since your last review. Nothing was sent. Check the new values, then approve again.',
      );
    }
    if (reviewed.some((field) => field.flag === 'upload_blocked')) {
      throw new AppError(
        409,
        'UPLOAD_NEEDED',
        'This portal needs the CV uploaded before the form is sent, which JobPilot blocks. Apply on the portal yourself.',
      );
    }
    const empty = reviewed.filter((field) => field.required && !field.value);
    if (empty.length > 0) {
      throw new AppError(
        409,
        'FORM_INCOMPLETE',
        `Required and still empty: ${empty.map((field) => field.label).join(', ')}. Fill it in the browser window first.`,
      );
    }

    const nonce = this.#browser.approve(page, form.target);
    // Atomic, and it survives a crash (FAIL-5).
    const claimed = this.#db
      .update(applications)
      .set({ approvalNonce: nonce, approvedAt: new Date().toISOString() })
      .where(
        and(
          eq(applications.id, id),
          eq(applications.status, 'needs_review'),
          isNull(applications.approvalNonce),
        ),
      )
      .run();
    if (claimed.changes !== 1) {
      throw new AppError(409, 'NOT_IN_REVIEW', 'This was already decided.');
    }
    let problem;
    try {
      const answer = await this.#browser.submitApproved(nonce, () =>
        pressSubmit(page, adapter.form),
      );
      if (adapter.wasAccepted(answer)) {
        this.#save(id, {
          status: 'applied',
          appliedAt: new Date().toISOString(),
          approvalNonce: null,
          reviewError: null,
        });
        if (row.runId) {
          this.#db
            .update(agentRuns)
            .set({ jobsAppliedCount: sql`${agentRuns.jobsAppliedCount} + 1` })
            .where(eq(agentRuns.id, row.runId))
            .run();
        }
        this.#step(row, {
          actionType: 'submit_approved',
          detailText: `Sent after your approval: ${title(row)}`,
          targetUrl: form.target.url,
        });
        await this.release(id);
        return;
      }
      if (!answer.sent) {
        problem = 'The form did not send anything. Look at the browser window.';
      } else if (answer.status === null) {
        problem = `The portal did not answer. ${mayBeSent} Check there before you approve again.`;
      } else {
        problem =
          `The portal did not accept the application (${answer.status}). ${adapter.refusal(answer)}`.trim();
      }
    } catch (error) {
      this.#log.error(error, 'Submission failed');
      problem = error instanceof AppError ? error.message : 'Sending failed.';
    }
    this.#save(id, { approvalNonce: null, reviewError: problem });
    this.#step(row, {
      actionType: 'error',
      detailText: `${title(row)}: ${problem}`,
      status: 'error',
    });
    throw new AppError(502, 'SUBMIT_FAILED', problem);
  }

  /** Opens a lost form again and puts the same answers in, without Claude. */
  async #refill(row: Row) {
    this.#requireReview(row, 'draft');
    const old = JSON.parse(row.filledFieldsJson) as FilledField[];
    try {
      const page = await this.open(row.id, row.externalUrl);
      if (await detectWall(page)) {
        throw new Error('The portal asks you to sign in or to pass a check.');
      }
      const form = await readForm(page, this.#portal(row.externalUrl).form);
      const fills = old.flatMap(({ label, source, value }): Fill[] => {
        const field = form?.fields.find((now) => now.label === label);
        if (!field || !source) return [];
        const typed = source.kind === 'browser' ? { typed: value } : {};
        return [{ index: field.index, source, ...typed }];
      });
      await this.#fillAndCapture(row.id, page, fills);
    } catch (error) {
      await this.release(row.id);
      const reason = error instanceof Error ? error.message : String(error);
      const reviewError = `The form could not be filled in again: ${reason.split('\n')[0]}`;
      this.#save(row.id, { status: 'draft', reviewError });
      throw new AppError(502, 'REFILL_FAILED', reviewError);
    }
  }

  async #fillAndCapture(id: string, page: Page, fills: Fill[]) {
    const { form: selector, origin } = this.#portal(this.#read(id).externalUrl);
    // Before the first answer goes in: from now on the page can send nothing.
    this.#browser.seal(page);
    const form = await readForm(page, selector);
    if (!form?.canSubmit) {
      throw new AppError(409, 'NO_FORM', 'This page has no application form.');
    }
    if (form.target.method !== 'POST') {
      throw new Error('This form would put your answers in a link.');
    }
    if (new URL(form.target.url).origin !== origin) {
      throw new Error('This form sends to another site.');
    }

    const saved = savedAnswers(this.#db);
    const done = new Map<
      number,
      { source: Source; value?: string; flag: FilledField['flag'] }
    >();
    // Files last, so an upload that starts by itself is easy to tell apart.
    const isFile = (fill: Fill) => Number(fill.source.kind === 'cv');
    for (const fill of fills.toSorted((a, b) => isFile(a) - isFile(b))) {
      const field = form.fields.find((item) => item.index === fill.index);
      if (!field || field.kind === 'password') continue;
      const { kind, key } = fill.source;
      if (kind === 'cv') {
        if (field.kind !== 'file' || !saved.cv) continue;
        const source = { kind, key, label: 'Your CV' };
        const calls = this.#browser.blockedCalls(page);
        await attachFile(page, field, this.#cvFile(saved.cv));
        await page.waitForTimeout(uploadWatchMs);
        const isBlocked = this.#browser.blockedCalls(page) > calls;
        done.set(field.index, {
          source,
          flag: isBlocked ? 'upload_blocked' : null,
        });
        continue;
      }
      if (field.kind === 'file') continue;
      let answer: { label: string; value: string } | undefined;
      if (kind === 'browser' && fill.typed) {
        answer = { label: fill.source.label, value: fill.typed };
      } else if (kind === 'profile') {
        const entry = saved.profile.find(([name]) => name === key);
        answer = entry && { label: entry[1], value: entry[2] };
      } else if (kind === 'qa') {
        const snippet = saved.snippets.find((item) => String(item.id) === key);
        answer = snippet && {
          label: snippet.questionPattern,
          value: snippet.answerText,
        };
      }
      if (!answer) continue;
      const fits = await fillField(page, field, answer.value);
      done.set(field.index, {
        source: { kind, key, label: answer.label },
        ...(field.kind === 'text' && { value: answer.value }),
        flag: fits ? null : 'does_not_fit',
      });
    }

    const filled = await readForm(page, selector);
    if (!filled) throw new Error('The form disappeared while it was filled.');
    if (describe(filled.target) !== describe(form.target)) {
      throw new Error('The page changed where the form goes.');
    }
    await this.#capture(id, page, filled, (field) => {
      const result = done.get(field.index);
      if (!result) {
        return {
          ...field,
          source: null,
          flag: field.value ? null : 'no_answer',
        };
      }
      const { source, value } = result;
      let { flag } = result;
      if (!flag && value !== undefined && !isSameText(field.value, value)) {
        flag = 'changed_by_page';
      }
      return {
        ...field,
        source: flag === 'does_not_fit' ? null : source,
        flag,
      };
    });
  }

  /** Saves what the form holds now, with a picture, for the user to review. */
  async #capture(
    id: string,
    page: Page,
    form: Form,
    explain: (field: FormField) => FilledField,
  ) {
    const fields = form.fields.map(explain);
    const image = await page.screenshot({ fullPage: true, timeout: 10_000 });
    const name = `${randomUUID()}.png`;
    mkdirSync(this.#screenshots(), { recursive: true });
    writeFileSync(path.join(this.#screenshots(), name), image);
    const before = this.#read(id);
    const oldFile = this.screenshotFile(before);
    const row = this.#save(id, {
      status: 'needs_review',
      filledFieldsJson: JSON.stringify(fields),
      formTarget: describe(form.target),
      reviewScreenshotName: name,
      // This warning must survive a new fill, or the job is applied to twice.
      reviewError: before.reviewError?.includes(mayBeSent)
        ? before.reviewError
        : null,
    });
    if (oldFile) this.#deleteFile(oldFile);
    const open = fields.filter((field) => field.flag).length;
    this.#step(row, {
      actionType: 'needs_review',
      detailText: `Ready for your review: ${title(row)}. ${fields.length - open} fields filled, ${open} to check.`,
      targetUrl: page.url(),
      screenshotName: name,
      status: open > 0 ? 'warn' : 'ok',
    });
  }

  deleteScreenshot(row: Row) {
    const file = this.screenshotFile(row);
    if (file) this.#deleteFile(file);
  }

  #deleteFile(file: string) {
    try {
      rmSync(file, { force: true });
    } catch (error) {
      this.#log.warn(error, 'Could not delete a screenshot');
    }
  }

  #screenshots() {
    return path.join(this.#dataDir, 'screenshots');
  }

  #cvFile(cv: { stored: string; name: string }) {
    const file = containedPath(path.join(this.#dataDir, 'cv'), cv.stored);
    if (!file) throw new Error('The stored CV has an invalid name.');
    return {
      name: cv.name,
      mimeType: 'application/pdf',
      buffer: readFileSync(file),
    };
  }

  #portal(jobUrl: string) {
    if (!this.#adapter?.isJobUrl(jobUrl)) {
      throw new AppError(
        409,
        'PORTAL_NOT_READY',
        'JobPilot can only fill in forms on the running test portal.',
      );
    }
    return this.#adapter;
  }

  #tab(id: string) {
    const page = this.#tabs.get(id);
    if (!page || page.isClosed()) throw new Error('The form tab was closed.');
    return page;
  }

  async #openTab(row: Row) {
    const page = this.#tabs.get(row.id);
    return page && !page.isClosed() ? page : this.#lose(row);
  }

  /** Takes a row out of review, because its form can no longer be sent. */
  async #lose(
    row: Row,
    code = 'FORM_STALE',
    message = 'The filled form is gone, because its tab was closed. Nothing was sent.',
  ): Promise<never> {
    await this.release(row.id);
    this.#save(row.id, { status: 'draft', reviewError: message });
    throw new AppError(409, code, `${message} Select Fill again.`);
  }

  #requireReview(row: Row, ...also: Row['status'][]) {
    if (row.status !== 'needs_review' && !also.includes(row.status)) {
      throw new AppError(
        409,
        'NOT_IN_REVIEW',
        `This application is not waiting for review. It is ${row.status}.`,
      );
    }
  }

  #read(id: string) {
    const row = this.#db
      .select()
      .from(applications)
      .where(eq(applications.id, id))
      .get();
    if (!row) throw new AppError(404, 'NOT_FOUND', 'No such application.');
    return row;
  }

  #save(id: string, values: Partial<typeof applications.$inferInsert>) {
    const row = this.#db
      .update(applications)
      .set(values)
      .where(eq(applications.id, id))
      .returning()
      .get();
    if (!row) throw new AppError(404, 'NOT_FOUND', 'No such application.');
    return row;
  }

  #step(row: Row, entry: StepLog) {
    if (row.runId) {
      this.#runLog.add(row.runId, { ...entry, applicationId: row.id });
    }
  }
}

const title = (row: Row) =>
  [row.jobTitle, row.company].filter(Boolean).join(', ');

const describe = ({ method, url }: { method: string; url: string }) =>
  `${method} ${url}`;

/** Text areas turn line ends into \n. */
const isSameText = (a: string, b: string) =>
  a.replaceAll('\r\n', '\n') === b.replaceAll('\r\n', '\n');

const isSame = (a: FormField[], b: FormField[]) =>
  JSON.stringify(a.map(({ label, value }) => [label, value])) ===
  JSON.stringify(b.map(({ label, value }) => [label, value]));
