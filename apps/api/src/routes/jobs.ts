import { setTimeout as sleep } from 'node:timers/promises';
import {
  jobQuerySchema,
  maxWatched,
  normalizeJobUrl,
  watchSchema,
  type JobPage,
  type SyncResult,
  type WatchedCompany,
} from '@jobpilot/shared';
import { and, asc, count, eq, inArray, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import {
  applications,
  candidateProfile,
  discoveredJobs,
  watchedCompanies,
} from '../db/schema.ts';
import { AppError, ok } from '../errors.ts';
import { rateLimit } from '../rate-limit.ts';
import type { FetchJson } from '../services/fetch-json.ts';
import { feedUrl, parseFeed, type FeedJob } from '../services/job-feeds.ts';
import {
  matchesKeywords,
  matchesPlaces,
  scoreJob,
} from '../services/job-match.ts';

const pauseMs = 1000;

type Watched = typeof watchedCompanies.$inferSelect;

export function jobRoutes(
  app: FastifyInstance,
  db: Db,
  fetchJson: FetchJson,
  closing: AbortSignal,
) {
  let isSyncing = false;

  const watchlist = (): WatchedCompany[] =>
    db
      .select({
        id: watchedCompanies.id,
        source: watchedCompanies.source,
        slug: watchedCompanies.slug,
        last_synced_at: watchedCompanies.lastSyncedAt,
        last_error: watchedCompanies.lastError,
        job_count: count(discoveredJobs.id),
      })
      .from(watchedCompanies)
      .leftJoin(
        discoveredJobs,
        eq(discoveredJobs.watchedCompanyId, watchedCompanies.id),
      )
      .groupBy(watchedCompanies.id)
      .orderBy(asc(watchedCompanies.id))
      .all();

  /** Makes the stored openings of one company equal to its feed. */
  function store(company: Watched, jobs: FeedJob[], result: SyncResult) {
    db.transaction((tx) => {
      const known = new Set(
        tx
          .select({ externalId: discoveredJobs.externalId })
          .from(discoveredJobs)
          .where(eq(discoveredJobs.watchedCompanyId, company.id))
          .all()
          .map(({ externalId }) => externalId),
      );
      for (const job of jobs) {
        const values = {
          ...job,
          source: company.source,
          watchedCompanyId: company.id,
        };
        tx.insert(discoveredJobs)
          .values(values)
          .onConflictDoUpdate({
            target: [discoveredJobs.source, discoveredJobs.externalId],
            set: values,
          })
          .run();
        if (known.delete(job.externalId)) result.updated += 1;
        else result.added += 1;
      }
      // Closed openings. Those saved in the tracker have their own row there.
      for (const externalId of known) {
        tx.delete(discoveredJobs)
          .where(
            and(
              eq(discoveredJobs.watchedCompanyId, company.id),
              eq(discoveredJobs.externalId, externalId),
            ),
          )
          .run();
      }
      result.removed += known.size;
    });
  }

  app.get('/watchlist', () => ok(watchlist()));

  app.post('/watchlist', (request, reply) => {
    const { source, slug } = watchSchema.parse(request.body);
    const all = watchlist();
    if (all.length >= maxWatched) {
      throw new AppError(
        409,
        'WATCHLIST_FULL',
        `The watchlist holds at most ${maxWatched} companies.`,
      );
    }
    const isSame = (item: WatchedCompany) =>
      item.source === source && item.slug.toLowerCase() === slug.toLowerCase();
    if (all.some(isSame)) {
      throw new AppError(409, 'ALREADY_WATCHED', 'This company is listed.');
    }
    db.insert(watchedCompanies).values({ source, slug }).run();
    reply.code(201);
    return ok(watchlist());
  });

  app.delete('/watchlist/:id', (request) => {
    const { id } = z
      .object({ id: z.coerce.number().int().min(1) })
      .parse(request.params);
    const { changes } = db
      .delete(watchedCompanies)
      .where(eq(watchedCompanies.id, id))
      .run();
    if (changes === 0) {
      throw new AppError(404, 'NOT_FOUND', 'No such company.');
    }
    return ok(watchlist());
  });

  app.post('/jobs/sync', { onRequest: rateLimit(5) }, async (request) => {
    if (isSyncing) {
      throw new AppError(409, 'SYNC_RUNNING', 'A sync is already running.');
    }
    isSyncing = true;
    const result: SyncResult = { added: 0, updated: 0, removed: 0, failed: 0 };
    try {
      const companies = db.select().from(watchedCompanies).all();
      for (const [index, company] of companies.entries()) {
        // One request a second, so no job board gets a burst.
        if (index > 0) await sleep(pauseMs, undefined, { signal: closing });
        let lastError: string | null = null;
        try {
          const { source, slug } = company;
          const body = await fetchJson(feedUrl(source, slug), closing);
          const jobs = parseFeed(source, slug, body);
          // The user can remove a company while its feed loads.
          const isWatched = db
            .select()
            .from(watchedCompanies)
            .where(eq(watchedCompanies.id, company.id))
            .get();
          if (isWatched) store(company, jobs, result);
        } catch (error) {
          if (closing.aborted) throw error;
          if (!(error instanceof AppError)) request.log.error(error);
          lastError =
            error instanceof AppError ? error.message : 'Sync failed.';
          result.failed += 1;
        }
        db.update(watchedCompanies)
          .set({
            lastError,
            ...(!lastError && { lastSyncedAt: new Date().toISOString() }),
          })
          .where(eq(watchedCompanies.id, company.id))
          .run();
      }
      return ok(result);
    } finally {
      isSyncing = false;
    }
  });

  // shortcut: reads and scores every stored opening per call, add an index table when lists pass about 10,000 openings
  app.get('/jobs', (request) => {
    const query = jobQuerySchema.parse(request.query);
    const profile = db.select().from(candidateProfile).get()!;
    const skills = JSON.parse(profile.skillsJson) as string[];
    const stored = db.select().from(discoveredJobs).all();
    const found = stored
      .filter(
        (job) =>
          matchesPlaces(job, query.places) &&
          matchesKeywords(job, query.keywords),
      )
      .map((job) => ({ job, ...scoreJob(job, skills) }))
      .filter(({ score }) => score >= query.min_score)
      .sort(
        (a, b) =>
          b.score - a.score ||
          (b.job.postedAt ?? '').localeCompare(a.job.postedAt ?? '') ||
          a.job.id - b.job.id,
      );
    const start = (query.page - 1) * query.page_size;
    const page = found.slice(start, start + query.page_size);
    const saved = new Set(
      db
        .select({ url: applications.normalizedUrl })
        .from(applications)
        .where(
          and(
            ne(applications.status, 'failed'),
            inArray(
              applications.normalizedUrl,
              page.map(({ job }) => normalizeJobUrl(job.url)),
            ),
          ),
        )
        .all()
        .map(({ url }) => url),
    );
    return ok<JobPage>({
      items: page.map(({ job, score, matched_skills }) => ({
        id: job.id,
        source: job.source,
        company: job.company,
        title: job.title,
        location: job.location,
        is_remote: job.isRemote,
        url: job.url,
        description: job.description,
        posted_at: job.postedAt,
        score,
        matched_skills,
        is_saved: saved.has(normalizeJobUrl(job.url)),
      })),
      total: found.length,
      stored: stored.length,
    });
  });
}
