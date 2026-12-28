import { snippetSchema, type Snippet } from '@jobpilot/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { qaSnippets } from '../db/schema.ts';
import { AppError, ok } from '../errors.ts';

const fields = {
  id: qaSnippets.id,
  question_pattern: qaSnippets.questionPattern,
  answer_text: qaSnippets.answerText,
  updated_at: qaSnippets.updatedAt,
};

const paramsSchema = z.object({ id: z.coerce.number().int().min(1) });

function found(snippet: Snippet | undefined) {
  if (snippet) return ok(snippet);
  throw new AppError(404, 'SNIPPET_NOT_FOUND', 'No snippet has this id.');
}

export function snippetRoutes(app: FastifyInstance, db: Db) {
  const values = (body: unknown) => {
    const input = snippetSchema.parse(body);
    return {
      questionPattern: input.question_pattern,
      answerText: input.answer_text,
    };
  };

  app.get('/qa-snippets', () =>
    ok(db.select(fields).from(qaSnippets).orderBy(asc(qaSnippets.id)).all()),
  );

  app.post('/qa-snippets', (request, reply) => {
    reply.code(201);
    return ok(
      db
        .insert(qaSnippets)
        .values(values(request.body))
        .returning(fields)
        .get(),
    );
  });

  app.put('/qa-snippets/:id', (request) => {
    const { id } = paramsSchema.parse(request.params);
    return found(
      db
        .update(qaSnippets)
        .set(values(request.body))
        .where(eq(qaSnippets.id, id))
        .returning(fields)
        .get(),
    );
  });

  app.delete('/qa-snippets/:id', (request) => {
    const { id } = paramsSchema.parse(request.params);
    return found(
      db
        .delete(qaSnippets)
        .where(eq(qaSnippets.id, id))
        .returning(fields)
        .get(),
    );
  });
}
