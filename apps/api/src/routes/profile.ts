import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { profileSchema, type Profile } from '@jobpilot/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/client.ts';
import { candidateProfile } from '../db/schema.ts';
import { AppError, ok } from '../errors.ts';

const maxCvBytes = 5 * 1024 * 1024;

/** The full path of a file directly inside folder, or null if name leaves it. */
function containedPath(folder: string, name: string) {
  const file = path.resolve(folder, name);
  return path.dirname(file) === path.resolve(folder) ? file : null;
}

/** The browser sends the name URL-encoded, because headers are ASCII only. */
function readFileName(header: unknown) {
  let name = '';
  try {
    // win32 splits on both slash types.
    name = path.win32
      .basename(decodeURIComponent(typeof header === 'string' ? header : ''))
      .trim();
  } catch {
    // Malformed encoding: refused below.
  }
  if (name === '' || name === '.' || name === '..' || name.length > 255) {
    throw new AppError(
      400,
      'INVALID_FILE_NAME',
      'X-File-Name must hold the URL-encoded file name.',
    );
  }
  return name;
}

export function profileRoutes(app: FastifyInstance, db: Db, dataDir: string) {
  const cvFolder = path.join(dataDir, 'cv');

  const readRow = () => {
    const row = db.select().from(candidateProfile).get();
    if (!row) throw new Error('candidate_profile has no row');
    return row;
  };
  const readProfile = (): Profile => {
    const row = readRow();
    return {
      full_name: row.fullName,
      email: row.email,
      phone: row.phone,
      location: row.location,
      summary: row.summary,
      skills: JSON.parse(row.skillsJson) as string[],
      links: JSON.parse(row.linksJson) as string[],
      target_hours: row.targetHours,
      preferred_setup: row.preferredSetup,
      cv_text: row.cvText,
      cv_file_name: row.cvFileName,
      updated_at: row.updatedAt,
    };
  };
  const update = (values: Partial<typeof candidateProfile.$inferInsert>) =>
    db
      .update(candidateProfile)
      .set(values)
      .where(eq(candidateProfile.id, 1))
      .run();

  app.get('/profile', () => ok(readProfile()));

  app.put('/profile', (request) => {
    const input = profileSchema.parse(request.body);
    update({
      fullName: input.full_name,
      email: input.email,
      phone: input.phone,
      location: input.location,
      summary: input.summary,
      skillsJson: JSON.stringify(input.skills),
      linksJson: JSON.stringify(input.links),
      targetHours: input.target_hours,
      preferredSetup: input.preferred_setup,
      cvText: input.cv_text,
    });
    return ok(readProfile());
  });

  app.get('/profile/cv', (_request, reply) => {
    const { cvStoredName, cvFileName } = readRow();
    const file = cvStoredName && containedPath(cvFolder, cvStoredName);
    if (file) {
      try {
        const pdf = readFileSync(file);
        const name = encodeURIComponent(cvFileName ?? 'cv.pdf');
        return reply
          .type('application/pdf')
          .header('x-content-type-options', 'nosniff')
          .header('content-disposition', `inline; filename*=UTF-8''${name}`)
          .send(pdf);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    throw new AppError(404, 'CV_NOT_FOUND', 'No CV is stored. Upload one.');
  });

  app.register((upload, _options, done) => {
    // Takes any type, so a renamed file fails on its bytes, not its label.
    upload.removeAllContentTypeParsers();
    upload.addContentTypeParser(
      '*',
      { parseAs: 'buffer' },
      (_request, body, parsed) => parsed(null, body),
    );

    upload.post('/profile/cv', { bodyLimit: maxCvBytes }, (request, reply) => {
      const pdf = request.body;
      if (
        !Buffer.isBuffer(pdf) ||
        pdf.subarray(0, 5).toString('latin1') !== '%PDF-'
      ) {
        throw new AppError(400, 'NOT_A_PDF', 'The file is not a PDF.');
      }
      const cvFileName = readFileName(request.headers['x-file-name']);
      const cvStoredName = `${randomUUID()}.pdf`;
      const file = path.join(cvFolder, cvStoredName);
      const oldName = readRow().cvStoredName;

      mkdirSync(cvFolder, { recursive: true });
      try {
        writeFileSync(file, pdf);
        update({ cvFileName, cvStoredName });
      } catch (error) {
        rmSync(file, { force: true });
        throw error;
      }

      const oldFile = oldName && containedPath(cvFolder, oldName);
      if (oldFile) {
        try {
          rmSync(oldFile, { force: true });
        } catch (error) {
          // The new CV is already active, so this is not an upload failure.
          request.log.warn(error, 'Could not delete the previous CV');
        }
      }
      reply.code(201);
      return reply.send(ok(readProfile()));
    });
    done();
  });
}
