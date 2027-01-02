import type { JobPlace, JobQuery } from '@jobpilot/shared';
import { expect, test } from 'vitest';
import { matchesKeywords, matchesPlaces, scoreJob } from './job-match.ts';

const job = (values: object = {}) => ({
  title: 'Engineer',
  location: '',
  isRemote: false,
  description: '',
  ...values,
});
type Keywords = JobQuery['keywords'];

test.each<[string, Keywords, boolean]>([
  ['Software Engineering Internship', ['intern'], true],
  ['Internal Tools Engineer', ['intern'], false],
  ['International Sales', ['intern'], false],
  ['Practicum student (OJT)', ['ojt'], true],
  ['Jr. Web Developer', ['junior'], true],
  ['Entry-level Developer', ['junior'], true],
  ['Fullstack Engineer', ['full-stack'], true],
  ['Full Stack Engineer', ['full-stack'], true],
  ['AI Engineer', ['ai'], true],
  ['Maintainer', ['ai'], false],
  ['Software Intern', ['intern', 'software'], true],
  ['Marketing Intern', ['intern', 'software'], false],
  ['Senior Software Engineer', ['intern', 'software'], false],
  ['Software Engineer', ['ai', 'software'], true],
  ['Anything', [], true],
  ['Graduate Software Engineer', ['junior', 'software'], true],
  ['Software Engineer, New Grads', ['junior', 'software'], true],
  ['Software Engineering Apprenticeship', ['junior', 'software'], true],
  ['Back-end Internship', ['intern', 'software'], true],
  ['Backend Engineer Intern', ['intern', 'software'], true],
  ['Front-End Intern', ['intern', 'software'], true],
  ['Junior SWE', ['junior', 'software'], true],
  ['Mobile Engineer Intern', ['intern', 'software'], true],
  ['Web Development OJT', ['ojt', 'software'], true],
  ['Junior Python Engineer', ['junior', 'software'], true],
  ['LLMs Research Intern', ['intern', 'ai'], true],
  ['Graduate Recruiter', ['junior', 'software', 'ai'], false],
  ['Marketing Intern', ['intern', 'software', 'ai'], false],
  ['Web Content Intern', ['intern', 'software'], false],
  ['Undergraduate Advisor, Software', ['junior', 'software'], false],
  ['Senior Back-end Engineer', ['intern', 'junior', 'software'], false],
  ['Lead Software Engineer, Graduate Tools', ['junior', 'software'], false],
  ['Graduate Software Program Manager', ['junior', 'software'], false],
])('%s with %j: %s', (title, keywords, expected) => {
  expect(matchesKeywords(job({ title }), keywords)).toBe(expected);
});

test('tools count in the description, common words do not', () => {
  const post = job({
    description:
      'Our software uses React.js, TypeScript and Node.js. We react fast. AI.',
  });
  for (const keyword of ['react', 'typescript', 'node'] as const) {
    expect(matchesKeywords(post, [keyword])).toBe(true);
  }
  expect(matchesKeywords(post, ['software'])).toBe(false);
  expect(matchesKeywords(post, ['ai'])).toBe(false);
  const verb = job({ description: 'You react fast to a node failure.' });
  expect(matchesKeywords(verb, ['react', 'node'])).toBe(false);
});

test.each<[string, boolean, JobPlace[]]>([
  ['Makati, Metro Manila', false, ['philippines', 'apac']],
  ['Remote - Philippines', false, ['philippines', 'remote', 'apac']],
  ['Singapore', true, ['remote', 'apac']],
  ['Anywhere', false, ['remote', 'worldwide']],
  ['Remote, US', false, ['remote']],
  ['Remote', false, ['remote']],
  ['Berlin', false, []],
  ['Bangkok based', false, ['apac']],
  ['Bengaluru; Gurugram', false, ['apac']],
  ['Hanoi OR Ho Chi Minh City', false, ['apac']],
  ['Southeast Asia', false, ['apac']],
  ['SEA', false, ['apac']],
  ['Deep sea port, Norway', false, []],
  ['BGC, Taguig', false, ['philippines', 'apac']],
  ['Bonifacio Global City', false, ['philippines', 'apac']],
  ['Legazpi, Bicol', false, ['philippines', 'apac']],
  ['Cebu City', false, ['philippines', 'apac']],
  ['Home based - Worldwide', false, ['worldwide']],
  ['Global', false, ['worldwide']],
  ['', false, []],
])('%s (remote: %s) counts as %j', (location, isRemote, expected) => {
  const all = ['philippines', 'remote', 'apac', 'worldwide'] as const;
  expect(
    all.filter((place) => matchesPlaces(job({ location, isRemote }), [place])),
  ).toEqual(expected);
});

test('scores skills, level and place', () => {
  const skills = ['TypeScript', 'React', 'Java', 'C++'];
  const best = job({
    title: 'Software Intern',
    location: 'Manila',
    description: 'typescript, React, Java and C++.',
  });
  expect(scoreJob(best, skills)).toEqual({
    score: 100,
    matched_skills: skills,
  });
  const other = job({
    title: 'Senior Engineer',
    location: 'Berlin',
    description: 'JavaScript and React',
  });
  expect(scoreJob(other, skills)).toEqual({
    score: 15,
    matched_skills: ['React'],
  });
  expect(scoreJob(job(), [])).toEqual({ score: 10, matched_skills: [] });
});
