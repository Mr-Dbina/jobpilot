import { maxDescription } from '@jobpilot/shared';
import { expect, test } from 'vitest';
import { feedUrl, htmlToText, parseFeed } from './job-feeds.ts';

const unreadable = expect.objectContaining({ code: 'FEED_FAILED' }) as Error;

const greenhouse = {
  id: 101,
  title: ' Software  Intern ',
  absolute_url: 'https://job-boards.greenhouse.io/mayon/jobs/101',
  company_name: 'Mayon Labs',
  location: { name: 'Remote, Philippines' },
  content:
    '&lt;p&gt;Build with &lt;strong&gt;React&lt;/strong&gt; &amp;amp; Node.js&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Learn&lt;/li&gt;&lt;/ul&gt;',
  first_published: '2026-12-16T04:49:42-05:00',
};

test('reads a Greenhouse feed', () => {
  expect(parseFeed('greenhouse', 'mayon', { jobs: [greenhouse] })).toEqual([
    {
      externalId: '101',
      company: 'Mayon Labs',
      title: 'Software Intern',
      location: 'Remote, Philippines',
      isRemote: true,
      url: greenhouse.absolute_url,
      description: 'Build with React & Node.js\n• Learn',
      postedAt: '2026-12-16T09:49:42.000Z',
    },
  ]);
});

test('reads a Lever feed', () => {
  const job = {
    id: 'a-1',
    text: 'Junior Developer',
    hostedUrl: 'https://jobs.lever.co/mayon/a-1',
    categories: { location: 'Manila', allLocations: ['Manila', 'Cebu'] },
    workplaceType: 'remote',
    descriptionPlain: 'About us',
    lists: [{ text: 'Requirements', content: '<li>TypeScript</li>' }],
    additionalPlain: 'Apply soon',
    createdAt: 1785824225174,
  };
  expect(parseFeed('lever', 'mayon', [job])).toMatchObject([
    {
      externalId: 'a-1',
      company: 'mayon',
      location: 'Manila; Cebu',
      isRemote: true,
      description: 'About us\n\nRequirements\n• TypeScript\n\nApply soon',
      postedAt: new Date(1785824225174).toISOString(),
    },
  ]);
});

test('reads an Ashby feed and leaves out unlisted openings', () => {
  const job = {
    id: 'b-1',
    title: 'AI Intern',
    jobUrl: 'https://jobs.ashbyhq.com/mayon/b-1',
    isListed: true,
    location: 'Singapore',
    secondaryLocations: [{ location: 'Makati' }],
    address: { postalAddress: { addressCountry: 'Singapore' } },
    isRemote: false,
    descriptionPlain: 'Python',
    publishedAt: 'not a date',
  };
  const body = { jobs: [job, { ...job, id: 'b-2', isListed: false }] };
  expect(parseFeed('ashby', 'mayon', body)).toMatchObject([
    { externalId: 'b-1', location: 'Singapore; Makati', postedAt: null },
  ]);
});

test('drops broken entries, unsafe links and repeated ids', () => {
  const jobs = [
    greenhouse,
    { ...greenhouse, title: 'Newer title' },
    { ...greenhouse, id: 2, absolute_url: 'javascript:alert(1)' },
    { ...greenhouse, id: 3, title: ' ' },
    { ...greenhouse, id: undefined },
    null,
  ];
  expect(
    parseFeed('greenhouse', 'mayon', { jobs }).map(({ title }) => title),
  ).toEqual(['Newer title']);
});

test('cuts a very long description', () => {
  const content = 'x'.repeat(maxDescription + 5);
  const [job] = parseFeed('greenhouse', 'm', {
    jobs: [{ ...greenhouse, content }],
  });
  expect(job.description).toHaveLength(maxDescription);
});

test.each([null, 'text', {}, { jobs: 'x' }, { jobs: [{ id: 1 }] }])(
  'does not take %j for a company without openings',
  (body) => {
    expect(() => parseFeed('greenhouse', 'm', body)).toThrow(unreadable);
  },
);

test('an empty feed is a company without openings', () => {
  expect(parseFeed('lever', 'm', [])).toEqual([]);
});

test('turns markup into text once', () => {
  expect(htmlToText('<p>a<br>b</p><script>x</script>&#8226; &#x26;')).toBe(
    'a\nb\nx• &',
  );
  // Escaped markup stays text. It must not become markup and vanish.
  expect(htmlToText('&lt;img src=x&gt;')).toBe('<img src=x>');
  const startedAt = Date.now();
  htmlToText('<'.repeat(200_000));
  expect(Date.now() - startedAt).toBeLessThan(1000);
});

test('a company name cannot change the address', () => {
  expect(feedUrl('lever', '../x?y#z')).toBe(
    'https://api.lever.co/v0/postings/..%2Fx%3Fy%23z?mode=json',
  );
});
