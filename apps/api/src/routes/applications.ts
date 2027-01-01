import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  applicationQuerySchema,
  createApplicationSchema,
  decisionSchema,
  normalizeJobUrl,
  updateApplicationSchema,
  type Application,
  type ApplicationPage,
  type FilledField,
  type JobKit,
} from '@jobpilot/shared';
import { and, asc, count, desc, eq, ne, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { applicationsCsv } from '../csv.ts';
import type { Db } from '../db/client.ts';
import { applications } from '../db/schema.ts';
import { AppError, ok } from '../errors.ts';
import { rateLimit } from '../rate-limit.ts';
import type { FormReview } from '../services/form-review.ts';
import { draftKit } from '../services/job-kit.ts';
import type { Claude } from '../services/run-orchestrator.ts';

type Row = typeof applications.$inferSelect;

/** Lists every field, so approval_nonce and file names are never sent. */
const view = (row: Row): Application => ({
  id: row.id,
  run_id: row.runId,
  portal: row.portal,
  external_url: row.externalUrl,
  company: row.company,
  job_title: row.jobTitle,
  location: row.location,
  work_setup: row.workSetup,
  salary: row.salary,
  eligibility: row.eligibility,
  deadline: row.deadline,
  required_skills: JSON.parse(row.requiredSkillsJson) as string[],
  status: row.status,
  is_manual: row.isManual,
  interview_at: row.interviewAt,
  interview_link: row.interviewLink,
  notes: row.notes,
  applied_at: row.appliedAt,
  follow_up_on: row.followUpOn,
  job_description: row.jobDescription,
  kit: row.kitJson === null ? null : (JSON.parse(row.kitJson) as JobKit),
  filled_fields: JSON.parse(row.filledFieldsJson) as FilledField[],
  form_target: row.formTarget,
  review_error: row.reviewError,
  has_screenshot: row.reviewScreenshotName !== null,
  created_at: row.createdAt,
  updated_at: row.updatedAt,
});

/** Drizzle leaves out the undefined ones. */
const columns = (input: z.infer<typeof updateApplicationSchema>) => ({
  company: input.company,
  jobTitle: input.job_title,
  location: input.location,
  workSetup: input.work_setup,
  salary: input.salary,
  eligibility: input.eligibility,
  deadline: input.deadline,
  requiredSkillsJson:
    input.required_skills && JSON.stringify(input.required_skills),
  status: input.status,
  interviewAt: input.interview_at,
  interviewLink: input.interview_link,
  notes: input.notes,
  followUpOn: input.follow_up_on,
  jobDescription: input.job_description,
});

const noCase = (column: typeof applications.company) =>
  sql`${column} collate nocase`;

const orders = {
  updated_at: [desc(applications.updatedAt)],
  deadline: [sql`${applications.deadline} is null`, asc(applications.deadline)],
  company: [noCase(applications.company)],
  job_title: [sql`${applications.jobTitle} collate nocase`],
};

export function applicationRoutes(
  app: FastifyInstance,
  db: Db,
  forms: FormReview,
  claude: Claude,
  closing: AbortSignal,
) {
  const drafting = new Set<string>();
  const idOf = (params: unknown) => z.object({ id: z.uuid() }).parse(params).id;

  function read(id: string) {
    const row = db
      .select()
      .from(applications)
      .where(eq(applications.id, id))
      .get();
    if (!row) throw new AppError(404, 'NOT_FOUND', 'No such application.');
    return row;
  }

  /** Failed rows do not count, as in the database's unique index. */
  function refuseDuplicate(normalizedUrl: string, id = '') {
    const other = db
      .select()
      .from(applications)
      .where(
        and(
          eq(applications.normalizedUrl, normalizedUrl),
          ne(applications.status, 'failed'),
          ne(applications.id, id),
        ),
      )
      .get();
    if (other) {
      throw new AppError(
        409,
        'DUPLICATE_URL',
        `This link is already saved as "${other.jobTitle}".`,
      );
    }
  }

  const whereOf = (query: z.infer<typeof applicationQuerySchema>) => {
    const pattern = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
    return and(
      query.q
        ? or(
            ...[
              applications.jobTitle,
              applications.company,
              applications.location,
              applications.requiredSkillsJson,
              applications.notes,
            ].map((column) => sql`${column} like ${pattern} escape '\\'`),
          )
        : undefined,
      query.status ? eq(applications.status, query.status) : undefined,
      query.portal ? eq(applications.portal, query.portal) : undefined,
      query.run_id ? eq(applications.runId, query.run_id) : undefined,
    );
  };

  app.get('/applications', (request) => {
    const query = applicationQuerySchema.parse(request.query);
    const where = whereOf(query);
    return ok<ApplicationPage>({
      items: db
        .select()
        .from(applications)
        .where(where)
        .orderBy(...orders[query.sort], asc(applications.id))
        .limit(query.page_size)
        .offset((query.page - 1) * query.page_size)
        .all()
        .map(view),
      total: db
        .select({ total: count() })
        .from(applications)
        .where(where)
        .get()!.total,
    });
  });

  app.get('/applications/export.csv', (request, reply) => {
    const query = applicationQuerySchema.parse(request.query);
    const rows = db
      .select()
      .from(applications)
      .where(whereOf(query))
      .orderBy(...orders[query.sort], asc(applications.id))
      .all()
      .map(view);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header(
        'content-disposition',
        'attachment; filename="jobpilot-applications.csv"',
      )
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .send(applicationsCsv(rows));
  });

  app.post('/applications', (request, reply) => {
    const input = createApplicationSchema.parse(request.body);
    const normalizedUrl = normalizeJobUrl(input.external_url);
    refuseDuplicate(normalizedUrl);
    const { company, job_title: jobTitle, status = 'found' } = input;
    const row = db
      .insert(applications)
      .values({
        ...columns(input),
        id: randomUUID(),
        portal: input.portal,
        externalUrl: input.external_url,
        normalizedUrl,
        company,
        jobTitle,
        status,
        isManual: true,
        appliedAt: status === 'applied' ? new Date().toISOString() : null,
      })
      .returning()
      .get();
    reply.code(201);
    return ok(view(row));
  });

  app.get('/applications/:id', (request) =>
    ok(view(read(idOf(request.params)))),
  );

  app.patch('/applications/:id', async (request) => {
    const row = read(idOf(request.params));
    const input = updateApplicationSchema.parse(request.body);
    if (input.status) {
      forms.refuseBusy(row.id);
      refuseDuplicate(row.normalizedUrl, row.id);
      // Decided in the tracker instead, so the filled form is not needed.
      await forms.release(row.id);
    }
    const updated = db
      .update(applications)
      .set({
        ...columns(input),
        ...(input.status === 'applied' &&
          !row.appliedAt && { appliedAt: new Date().toISOString() }),
      })
      .where(eq(applications.id, row.id))
      .returning()
      .get();
    return ok(view(updated));
  });

  app.delete('/applications/:id', async (request) => {
    const row = read(idOf(request.params));
    forms.refuseBusy(row.id);
    await forms.release(row.id);
    db.delete(applications).where(eq(applications.id, row.id)).run();
    forms.deleteScreenshot(row);
    return ok(view(row));
  });

  /** Asks Claude for the fit, a cover note and answers. Sends nothing. */
  app.post(
    '/applications/:id/kit',
    { onRequest: rateLimit(10) },
    async (request) => {
      const row = read(idOf(request.params));
      if (!row.jobDescription) {
        throw new AppError(
          409,
          'NO_DESCRIPTION',
          'Paste the job description and save it first.',
        );
      }
      if (drafting.has(row.id)) {
        throw new AppError(
          409,
          'ALREADY_DRAFTING',
          'Claude is already working on this job.',
        );
      }
      drafting.add(row.id);
      try {
        const kit = await draftKit(db, claude, row, closing);
        // Read again: the user may have edited or deleted the row meanwhile.
        const { requiredSkillsJson } = read(row.id);
        const updated = db
          .update(applications)
          .set({
            kitJson: JSON.stringify(kit),
            ...(requiredSkillsJson === '[]' && {
              requiredSkillsJson: JSON.stringify(kit.required_skills),
            }),
          })
          .where(eq(applications.id, row.id))
          .returning()
          .get();
        return ok(view(updated));
      } finally {
        drafting.delete(row.id);
      }
    },
  );

  app.post('/applications/:id/decision', async (request) => {
    const { action } = decisionSchema.parse(request.body);
    return ok(view(await forms.decide(idOf(request.params), action)));
  });

  app.get('/applications/:id/screenshot', (request, reply) => {
    const file = forms.screenshotFile(read(idOf(request.params)));
    if (file) {
      try {
        const image = readFileSync(file);
        return reply
          .type('image/png')
          .header('x-content-type-options', 'nosniff')
          .send(image);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    throw new AppError(404, 'SCREENSHOT_NOT_FOUND', 'No screenshot is stored.');
  });
}
