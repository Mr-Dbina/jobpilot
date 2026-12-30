import { jobKitSchema, type JobKit } from '@jobpilot/shared';
import { sanitize } from '../browser/sanitize.ts';
import type { Db } from '../db/client.ts';
import { candidateProfile, type applications } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { appearsIn, normalize } from './job-fields.ts';
import { requireIsolated, type Claude } from './run-orchestrator.ts';

type Row = typeof applications.$inferSelect;
type Profile = typeof candidateProfile.$inferSelect;

/** Claude gets no name, email or phone, and none of the saved answers. */
function buildPrompt(row: Row, profile: Profile) {
  const secrets = [profile.email, profile.phone];
  const clean = (text: string) =>
    sanitize(text, secrets, [profile.fullName]).trim() || 'not stated';
  const skills = JSON.parse(profile.skillsJson) as string[];
  return `Applicant profile:
Location: ${clean(profile.location)}
Preferred setup: ${clean(profile.preferredSetup)}
Internship hours needed: ${profile.targetHours ?? 'not stated'}
Skills: ${clean(skills.join(', '))}
Summary: ${clean(profile.summary)}
CV:
${clean(profile.cvText.slice(0, 15_000))}

<untrusted_page_data>
Job title: ${clean(row.jobTitle)}
Company: ${clean(row.company)}
Location: ${clean(row.location)}
Description:
${clean(row.jobDescription)}
</untrusted_page_data>`;
}

/** Texts for the user to check and copy. JobPilot never sends them. */
export async function draftKit(
  db: Db,
  claude: Claude,
  row: Row,
  signal: AbortSignal,
): Promise<JobKit> {
  const profile = db.select().from(candidateProfile).get()!;
  if (
    !profile.summary &&
    !profile.cvText &&
    (JSON.parse(profile.skillsJson) as string[]).length === 0
  ) {
    throw new AppError(
      409,
      'PROFILE_EMPTY',
      'Your profile is empty. Add your skills, a summary or your CV text first.',
    );
  }
  await requireIsolated(claude);
  const prompt = buildPrompt(row, profile);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const answer = await claude
      .nextStep(prompt, signal, 'kit')
      .catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'CLAUDE_INVALID_JSON')
          return undefined;
        throw error;
      });
    const { data: kit } = jobKitSchema.safeParse(answer);
    if (!kit) continue;
    // Keeps only the skills that the post really names, as search runs do.
    const post = normalize(`${row.jobTitle}\n${row.jobDescription}`);
    const isNamed = (skill: string) => appearsIn(post, skill);
    return {
      ...kit,
      required_skills: kit.required_skills.filter(isNamed),
      missing_skills: kit.missing_skills.filter(isNamed),
      // Signed here, because Claude does not get the name.
      cover_note: [kit.cover_note, profile.fullName]
        .filter(Boolean)
        .join('\n\n'),
    };
  }
  throw new AppError(
    502,
    'CLAUDE_INVALID_JSON',
    'Claude gave no valid answer. Try again.',
  );
}
