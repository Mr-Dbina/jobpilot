import { expect, test } from 'vitest';
import { matchOption } from './form-page.ts';

const setups = ['', 'On-site', 'Hybrid', 'Remote'];
test.each([
  [setups, 'Remote', 'Remote'],
  [setups, 'on site', 'On-site'],
  [setups, 'I prefer remote work', 'Remote'],
  [setups, 'Remote or hybrid', undefined],
  [setups, 'Anything but remote', undefined],
  [setups, 'Not remote', undefined],
  [setups, 'Flexible', undefined],
  [['Yes', 'No'], 'Yes, any time', 'Yes'],
  [['Yes', 'No'], 'No, I cannot', 'No'],
  [['Yes', 'No'], 'Not now', undefined],
])('%j with "%s" picks %s', (options, answer, expected) => {
  expect(matchOption(options, answer)).toBe(expected);
});
