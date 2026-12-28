import { randomUUID } from 'node:crypto';
import {
  applicationQuerySchema,
  createApplicationSchema,
  normalizeJobUrl,
  updateApplicationSchema,
  type Application,
  type ApplicationPage,
} from '@jobpilot/shared';
import { and, asc, count, desc, eq, ne, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { applications } from '../db/schema.ts';
import { AppError, ok } from '../errors.ts';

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
});

const noCase = (column: typeof applications.company) =>
  sql`${column} collate nocase`;

const orders = {
  updated_at: [desc(applications.updatedAt)],
  deadline: [sql`${applications.deadline} is null`, asc(applications.deadline)],
  company: [noCase(applications.company)],
  job_title: [sql`${applications.jobTitle} collate nocase`],
};

export function applicationRoutes(app: FastifyInstance, db: Db) {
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

  app.get('/applications', (request) => {
    const query = applicationQuerySchema.parse(request.query);
    const pattern = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
    const where = and(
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

  app.patch('/applications/:id', (request) => {
    const row = read(idOf(request.params));
    const input = updateApplicationSchema.parse(request.body);
    if (input.status) refuseDuplicate(row.normalizedUrl, row.id);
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

  // Phase 4b adds the first screenshots. Delete the file here from then on.
  app.delete('/applications/:id', (request) => {
    const row = read(idOf(request.params));
    db.delete(applications).where(eq(applications.id, row.id)).run();
    return ok(view(row));
  });
}
