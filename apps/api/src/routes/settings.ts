import { settingsSchema, type Settings } from '@jobpilot/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.ts';
import { appSettings } from '../db/schema.ts';
import { ok } from '../errors.ts';

export function settingsRoutes(app: FastifyInstance, db: Db) {
  const read = () =>
    db
      .select({
        default_max_jobs: appSettings.defaultMaxJobs,
        default_max_steps_per_job: appSettings.defaultMaxStepsPerJob,
        action_delay_min_ms: appSettings.actionDelayMinMs,
        action_delay_max_ms: appSettings.actionDelayMaxMs,
        theme: appSettings.theme,
        notifications_enabled: appSettings.notificationsEnabled,
        updated_at: appSettings.updatedAt,
      })
      .from(appSettings)
      .get() satisfies (Settings & { updated_at: string }) | undefined;

  app.get('/settings', () => ok(read()));

  app.put('/settings', (request) => {
    const input = settingsSchema.parse(request.body);
    db.update(appSettings)
      .set({
        defaultMaxJobs: input.default_max_jobs,
        defaultMaxStepsPerJob: input.default_max_steps_per_job,
        actionDelayMinMs: input.action_delay_min_ms,
        actionDelayMaxMs: input.action_delay_max_ms,
        theme: input.theme,
        notificationsEnabled: input.notifications_enabled,
      })
      .where(eq(appSettings.id, 1))
      .run();
    return ok(read());
  });
}
