import type { AgentStep } from '@jobpilot/shared';

export const normalize = (text: string) =>
  text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Whole words and whole numbers only: "Java" is not in "JavaScript". */
export function appearsIn(pageText: string, value: string) {
  const escaped = normalize(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return false;
  return new RegExp(
    `(?<![\\p{L}\\p{N}]|\\d[.,])${escaped}(?![\\p{L}\\p{N}+#]|[.,]\\d)`,
    'u',
  ).test(pageText);
}

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const month =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const dateFormats = [
  /\b(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})\b/g,
  new RegExp(`\\b(?<m>${month})\\.? (?<d>\\d{1,2}),? (?<y>\\d{4})\\b`, 'g'),
  new RegExp(`\\b(?<d>\\d{1,2}) (?<m>${month})\\.?,? (?<y>\\d{4})\\b`, 'g'),
];

/** Relative, ambiguous (01/02/2027), partial or repeated dates give null. */
export function parseDeadline(text: string) {
  const clean = normalize(text);
  const dates = dateFormats.flatMap((format) =>
    [...clean.matchAll(format)].map(({ groups = {} }) => {
      const { y = '', m = '', d = '' } = groups;
      const monthNumber = Number(m) || months.indexOf(m.slice(0, 3)) + 1;
      return [y, monthNumber, d]
        .map((part) => String(part).padStart(2, '0'))
        .join('-');
    }),
  );
  const [date] = dates;
  if (!date || dates.length > 1) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  // Rejects dates that do not exist, such as February 30.
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().startsWith(date)
    ? date
    : null;
}

/** Keeps only the values that the page really shows (A15). */
export function groundOpening(
  step: Extract<AgentStep, { action: 'extract_job' }>,
  visibleText: string,
) {
  const pageText = normalize(visibleText);
  const shown = (value: string) =>
    appearsIn(pageText, value) ? value.trim() : '';
  return {
    company: shown(step.company),
    jobTitle: shown(step.job_title),
    location: shown(step.location),
    workSetup: shown(step.work_setup),
    salary: shown(step.salary),
    eligibility: shown(step.eligibility),
    deadline: parseDeadline(shown(step.deadline_text)),
    requiredSkillsJson: JSON.stringify(
      step.required_skills.map(shown).filter(Boolean),
    ),
  };
}
