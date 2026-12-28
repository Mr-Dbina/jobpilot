import {
  controlRunSchema,
  startRunSchema,
  type Run as RunView,
  type RunStep,
} from '@jobpilot/shared';
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { agentRuns, runSteps } from '../db/schema.ts';
import { ok } from '../errors.ts';
import { rateLimit } from '../rate-limit.ts';
import type { Run, RunEvent, RunLog } from '../services/run-log.ts';
import type { RunOrchestrator } from '../services/run-orchestrator.ts';

const heartbeatMs = 15_000;

const runView = (run: Run): RunView => ({
  id: run.id,
  goal_prompt: run.goalPrompt,
  portals: JSON.parse(run.portalsJson) as string[],
  mode: run.mode,
  status: run.status,
  max_jobs: run.maxJobs,
  max_steps_per_job: run.maxStepsPerJob,
  jobs_found_count: run.jobsFoundCount,
  jobs_skipped_count: run.jobsSkippedCount,
  pause_reason: run.pauseReason,
  started_at: run.startedAt,
  ended_at: run.endedAt,
});

const stepView = (step: typeof runSteps.$inferSelect): RunStep => ({
  id: step.id,
  step_number: step.stepNumber,
  application_id: step.applicationId,
  action_type: step.actionType,
  target_url: step.targetUrl,
  detail_text: step.detailText,
  status: step.status,
  created_at: step.createdAt,
});

export function runRoutes(
  app: FastifyInstance,
  db: Db,
  runs: RunOrchestrator,
  runLog: RunLog,
) {
  const idOf = (params: unknown) => z.object({ id: z.uuid() }).parse(params).id;
  const stepsAfter = (runId: string, stepId = 0) =>
    db
      .select()
      .from(runSteps)
      .where(and(eq(runSteps.runId, runId), gt(runSteps.id, stepId)))
      .orderBy(asc(runSteps.id))
      .all();

  app.post('/runs', { onRequest: rateLimit(60) }, async (request, reply) => {
    const run = await runs.start(startRunSchema.parse(request.body));
    return reply.code(201).send(ok(runView(run)));
  });

  app.get('/runs', () =>
    ok(
      db
        .select()
        .from(agentRuns)
        .orderBy(desc(agentRuns.startedAt))
        .limit(100)
        .all()
        .map(runView),
    ),
  );

  app.get('/runs/:id', (request) => {
    const run = runs.read(idOf(request.params));
    return ok({ ...runView(run), steps: stepsAfter(run.id).map(stepView) });
  });

  app.post('/runs/:id/control', async (request) => {
    const { action } = controlRunSchema.parse(request.body);
    return ok(runView(await runs.control(idOf(request.params), action)));
  });

  app.get('/runs/:id/events', (request, reply) => {
    const run = runs.read(idOf(request.params));
    const lastEventId = z.coerce
      .number()
      .int()
      .min(0)
      .default(0)
      .parse(request.headers['last-event-id']);

    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
    });
    const send = (event: string, data: unknown, id?: number) =>
      stream.write(
        `${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
      );
    const onEvent = ({ event, data }: RunEvent) => {
      if (event === 'step') return send(event, stepView(data), data.id);
      send(event, runView(data));
      if (event === 'done') stream.end();
    };

    // Nothing is awaited between the replay and the subscription, so no step
    // is missed or sent twice.
    for (const step of stepsAfter(run.id, lastEventId)) {
      onEvent({ event: 'step', data: step });
    }
    onEvent({ event: 'run_status', data: run });
    if (run.endedAt) return onEvent({ event: 'done', data: run });

    runLog.events.on(run.id, onEvent);
    const heartbeat = setInterval(() => send('heartbeat', {}), heartbeatMs);
    stream.on('close', () => {
      clearInterval(heartbeat);
      runLog.events.off(run.id, onEvent);
    });
  });
}
