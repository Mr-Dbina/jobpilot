import type { AgentStep } from '@jobpilot/shared';
import { expect, test } from 'vitest';
import { groundOpening, parseDeadline } from './job-fields.ts';

const step: Extract<AgentStep, { action: 'extract_job' }> = {
  action: 'extract_job',
  company: 'Mayon Labs',
  job_title: 'Software Intern',
  location: '',
  work_setup: '',
  salary: '',
  deadline_text: '',
  eligibility: '',
  required_skills: [],
  reason: '',
};
const page =
  'Software  Intern\nMayon Labs\nPHP 15,000 per month\nJavaScript, C++\nApply by January 15, 2027';

test('keeps values the page shows, whatever the case and spacing', () => {
  expect(
    groundOpening(
      {
        ...step,
        job_title: 'software intern',
        salary: 'PHP 15,000 per month',
        deadline_text: 'January 15, 2027',
        required_skills: ['JavaScript', 'C++'],
      },
      page,
    ),
  ).toMatchObject({
    jobTitle: 'software intern',
    company: 'Mayon Labs',
    salary: 'PHP 15,000 per month',
    deadline: '2027-01-15',
    requiredSkillsJson: '["JavaScript","C++"]',
  });
});

test('empties invented and cut-off values', () => {
  expect(
    groundOpening(
      {
        ...step,
        salary: 'PHP 15',
        eligibility: 'Fresh graduates',
        deadline_text: 'January 30, 2027',
        required_skills: ['Java', 'C', 'Python'],
      },
      page,
    ),
  ).toMatchObject({
    salary: '',
    eligibility: '',
    location: '',
    deadline: null,
    requiredSkillsJson: '[]',
  });
});

test.each([
  ['2027-01-20', '2027-01-20'],
  ['Apply before 30 January 2027', '2027-01-30'],
  ['Sept. 5, 2027', '2027-09-05'],
  ['February 30, 2027', null],
  ['01/02/2027', null],
  ['January 15', null],
  ['in two weeks', null],
  ['January 1, 2027 to January 9, 2027', null],
  ['', null],
])('parseDeadline(%s) is %s', (text, expected) => {
  expect(parseDeadline(text)).toBe(expected);
});
