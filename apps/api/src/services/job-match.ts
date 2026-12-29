import { jobLevels, type JobPlace, type JobQuery } from '@jobpilot/shared';
import { appearsIn, normalize } from './job-fields.ts';

type Keyword = JobQuery['keywords'][number];
type Job = {
  title: string;
  location: string;
  isRemote: boolean;
  description: string;
};

/** Words that most descriptions hold somewhere count in the title only. */
const keywords: Record<Keyword, { pattern: RegExp; titleOnly?: true }> = {
  intern: { pattern: /\b(interns?|internships?)\b/i, titleOnly: true },
  ojt: { pattern: /\b(OJT|on[- ]the[- ]job training|practicum)\b/i },
  junior: {
    pattern:
      /\b(junior|jr|entry[- ]level|new grad(uate)?|fresh grad(uate)?)\b/i,
    titleOnly: true,
  },
  'full-stack': { pattern: /\bfull[- ]?stack\b/i, titleOnly: true },
  software: {
    pattern: /\b(software|developer|programmer)\b/i,
    titleOnly: true,
  },
  ai: {
    pattern: /\b(AI|ML|LLM|artificial intelligence|machine learning)\b/i,
    titleOnly: true,
  },
  react: { pattern: /\bReact(\.?js)?\b/ },
  typescript: { pattern: /\bTypeScript\b/i },
  node: { pattern: /\bNode(\.?js)?\b/ },
};

const has = (job: Job, keyword: Keyword) => {
  const { pattern, titleOnly } = keywords[keyword];
  return (
    pattern.test(job.title) || (!titleOnly && pattern.test(job.description))
  );
};

const isLevel = (keyword: Keyword) =>
  (jobLevels as readonly string[]).includes(keyword);

/** Any chosen level, and any chosen topic. */
export function matchesKeywords(job: Job, chosen: Keyword[]) {
  const levels = chosen.filter(isLevel);
  const topics = chosen.filter((keyword) => !isLevel(keyword));
  return [levels, topics].every(
    (group) => group.length === 0 || group.some((keyword) => has(job, keyword)),
  );
}

const philippines =
  /\b(philippines|PH|manila|makati|taguig|quezon city|pasig|mandaluyong|cebu|davao|clark|iloilo|baguio|legazpi)\b/i;
const places: Record<JobPlace, (job: Job) => boolean> = {
  philippines: ({ location }) => philippines.test(location),
  remote: ({ location, isRemote }) =>
    isRemote || /\b(remote|work from home|anywhere)\b/i.test(location),
  apac: ({ location }) =>
    philippines.test(location) ||
    /\b(APAC|asia|asia[- ]pacific|singapore|malaysia|indonesia|vietnam|thailand|india|japan|korea|taiwan|hong kong|china|australia|new zealand)\b/i.test(
      location,
    ),
  // A bare "Remote" often means one country only, so it does not count.
  worldwide: ({ location }) =>
    /\b(worldwide|world[- ]wide|anywhere|global|globally)\b/i.test(location),
};

/** Any chosen place. */
export const matchesPlaces = (job: Job, chosen: JobPlace[]) =>
  chosen.length === 0 || chosen.some((place) => places[place](job));

const senior =
  /\b(senior|sr|staff|principal|lead|manager|director|head|vp|architect|chief)\b/i;

/**
 * 0 to 100, without Claude: up to 60 for profile skills that the post names
 * (5 give all 60), up to 25 for the level and up to 15 for the place.
 */
export function scoreJob(job: Job, skills: string[]) {
  const post = normalize(`${job.title}\n${job.description}`);
  const matched = skills.filter((skill) => appearsIn(post, skill));
  const enough = Math.min(5, skills.length) || 1;
  const skillPoints = Math.min(1, matched.length / enough) * 60;
  const isEarly = (['intern', 'ojt', 'junior'] as const).some((level) =>
    has(job, level),
  );
  const levelPoints = senior.test(job.title) ? 0 : isEarly ? 25 : 10;
  const placePoints = matchesPlaces(job, ['philippines', 'worldwide'])
    ? 15
    : matchesPlaces(job, ['remote', 'apac'])
      ? 7
      : 0;
  return {
    score: Math.round(skillPoints + levelPoints + placePoints),
    matched_skills: matched,
  };
}
