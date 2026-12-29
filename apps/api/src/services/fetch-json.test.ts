import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import {
  assertFeedUrl,
  fetchPublicJson,
  isPublicAddress,
  publicLookup,
} from './fetch-json.ts';

test('reads the three job feeds only', () => {
  for (const link of [
    'https://boards-api.greenhouse.io/v1/boards/a/jobs',
    'https://api.lever.co/v0/postings/a',
    'https://api.ashbyhq.com/posting-api/job-board/a',
  ]) {
    expect(assertFeedUrl(link).href).toBe(link);
  }
});

test.each([
  'http://api.lever.co/v0/postings/a',
  'https://api.lever.co:8443/',
  'https://user:pw@api.lever.co/',
  'https://api.lever.co.evil.test/',
  'https://evil.test/?api.lever.co',
  'https://api.lever.co@127.0.0.1/',
  'https://127.0.0.1/',
  'https://[::1]/',
  'https://169.254.169.254/latest/meta-data/',
  'https://localhost/',
  'https://www.linkedin.com/jobs/view/1',
  'file:///C:/Windows/win.ini',
  'javascript:alert(1)',
  'not a link',
])('refuses %s', async (link) => {
  const refused = expect.objectContaining({ code: 'URL_NOT_ALLOWED' }) as Error;
  expect(() => assertFeedUrl(link)).toThrow(refused);
  await expect(
    fetchPublicJson(link, new AbortController().signal),
  ).rejects.toThrow(refused);
});

test.each([
  '0.0.0.0',
  '10.1.2.3',
  '100.64.0.1',
  '127.0.0.1',
  '169.254.169.254',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '198.18.0.1',
  '224.0.0.1',
  '255.255.255.255',
  '::',
  '::1',
  '::ffff:127.0.0.1',
  '::ffff:8.8.8.8',
  '64:ff9b::7f00:1',
  'fc00::1',
  'fd12::1',
  'fe80::1',
  'ff02::1',
  '2002:7f00:1::',
])('%s is not public', (address) => {
  expect(isPublicAddress(address)).toBe(false);
});

test.each(['8.8.8.8', '172.32.0.1', '104.18.0.1', '2606:4700::1'])(
  '%s is public',
  (address) => {
    expect(isPublicAddress(address)).toBe(true);
  },
);

test('a name that resolves to this computer gets no connection', async () => {
  const resolve = promisify(publicLookup);
  for (const all of [true, false]) {
    await expect(resolve('localhost', { all })).rejects.toThrow(
      'localhost is a private address.',
    );
  }
});
