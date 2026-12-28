import { expect, test } from 'vitest';
import {
  formatDuration,
  isTestPortal,
  safeUrl,
  toLocalInput,
} from './format.ts';

test.each(['https://jobs.test/1', 'HTTP://jobs.test/1'])('links %s', (link) => {
  expect(safeUrl(link)).toBe(link);
});

test.each([
  'javascript:alert(1)',
  ' javascript:alert(1)',
  'data:text/html,x',
  'file:///C:/x',
  '/jobs/1',
  '',
  null,
])('does not link %j', (link) => {
  expect(safeUrl(link)).toBeUndefined();
});

test('only this computer counts as the test portal', () => {
  expect(isTestPortal('http://127.0.0.1:4100/jobs/1')).toBe(true);
  expect(isTestPortal('https://127.0.0.1.evil.test/jobs/1')).toBe(false);
  expect(isTestPortal('not a link')).toBe(false);
});

test('an interview time survives the form in any time zone', () => {
  const time = '2027-01-12T02:30:00.000Z';
  expect(new Date(toLocalInput(time)).toISOString()).toBe(time);
  expect(toLocalInput(null)).toBe('');
});

test('formats a duration', () => {
  expect(formatDuration(113_400)).toBe('1:53');
  expect(formatDuration(-5)).toBe('0:00');
});
