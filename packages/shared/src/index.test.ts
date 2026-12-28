import { expect, test } from 'vitest';
import { agentStepSchema, normalizeJobUrl } from './index.ts';

test.each([
  ['https://P.test/jobs/1/?utm_source=a&ref=b#top', 'https://p.test/jobs/1'],
  ['https://p.test/jobs?id=2&gclid=x&a=1', 'https://p.test/jobs?a=1&id=2'],
  ['https://p.test/', 'https://p.test/'],
])('normalizeJobUrl(%s) is %s', (link, expected) => {
  expect(normalizeJobUrl(link)).toBe(expected);
});

const isValid = (step: unknown) => agentStepSchema.safeParse({ step }).success;

test('the action contract accepts search_only actions', () => {
  expect(isValid({ action: 'navigate', ref: 'e12', reason: '' })).toBe(true);
  expect(isValid({ action: 'click', ref: 'f3e12', reason: '' })).toBe(true);
  expect(isValid({ action: 'finish', reason: 'done' })).toBe(true);
});

test.each([
  ['a form action', { action: 'fill', ref: 'e1', value: 'x', reason: '' }],
  ['another form action', { action: 'request_review', reason: '' }],
  ['an unknown action', { action: 'submit', ref: 'e1', reason: '' }],
  ['an extra field', { action: 'finish', reason: '', url: 'https://x.test' }],
  ['a URL as ref', { action: 'navigate', ref: 'https://x.test', reason: '' }],
  ['a missing field', { action: 'search', query: 'x', reason: '' }],
  ['no action', undefined],
])('the action contract rejects %s', (_name, step) => {
  expect(isValid(step)).toBe(false);
});
