import { httpUrl, maxDescription, type JobSource } from '@jobpilot/shared';
import { z } from 'zod';
import { AppError } from '../errors.ts';

const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  hellip: '…',
};

const decode = (text: string) =>
  text.replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,6});/gi, (all, name: string) => {
    if (!name.startsWith('#')) return entities[name.toLowerCase()] ?? all;
    const code = /^#x/i.test(name)
      ? parseInt(name.slice(2), 16)
      : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/**
 * For reading, not for safety: the result can still hold "<" and is only ever
 * shown as text.
 */
export const htmlToText = (html: string) =>
  decode(
    html
      .slice(0, 200_000)
      .replace(/<li\b[^<>]*>/gi, '\n• ')
      .replace(/<(br|\/p|\/div|\/h[1-6]|\/ul|\/ol)\b[^<>]*>/gi, '\n')
      .replace(/<[^<>]*>/g, ''),
  )
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim();

const text = z.string().nullish();
/** One line, so an input field shows it unchanged. */
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();
const title = z.string().transform(oneLine).pipe(z.string().min(1));
const time = z.union([z.string(), z.number()]).nullish();

const greenhouseJob = z.object({
  id: z.union([z.number(), z.string().min(1)]),
  title,
  absolute_url: httpUrl,
  company_name: text,
  location: z.object({ name: text }).nullish(),
  /** HTML with escaped markup. */
  content: text,
  first_published: time,
});

const leverJob = z.object({
  id: z.string().min(1),
  text: title,
  hostedUrl: httpUrl,
  categories: z
    .object({ location: text, allLocations: z.array(z.string()).nullish() })
    .nullish(),
  workplaceType: text,
  descriptionPlain: text,
  lists: z.array(z.object({ text, content: text })).nullish(),
  additionalPlain: text,
  createdAt: time,
});

const ashbyJob = z.object({
  id: z.string().min(1),
  title,
  jobUrl: httpUrl,
  isListed: z.boolean().nullish(),
  location: text,
  secondaryLocations: z.array(z.object({ location: text })).nullish(),
  address: z
    .object({ postalAddress: z.object({ addressCountry: text }).nullish() })
    .nullish(),
  isRemote: z.boolean().nullish(),
  descriptionPlain: text,
  publishedAt: time,
});

export type FeedJob = {
  externalId: string;
  company: string;
  title: string;
  location: string;
  isRemote: boolean;
  url: string;
  description: string;
  postedAt: string | null;
};

const join = (parts: (string | null | undefined)[]) =>
  [...new Set(parts.map((part) => part?.trim()).filter(Boolean))].join('; ');

function isoTime(value: string | number | null | undefined) {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** One reader per feed. undefined: this entry is not a listed opening. */
const readers: Record<
  JobSource,
  (entry: unknown, slug: string) => FeedJob | undefined
> = {
  greenhouse: (entry, slug) => {
    const { data: job } = greenhouseJob.safeParse(entry);
    return (
      job && {
        externalId: String(job.id),
        company: job.company_name?.trim() || slug,
        title: job.title,
        location: job.location?.name?.trim() ?? '',
        isRemote: /\bremote\b/i.test(job.location?.name ?? ''),
        url: job.absolute_url,
        description: htmlToText(decode(job.content ?? '')),
        postedAt: isoTime(job.first_published),
      }
    );
  },
  lever: (entry, slug) => {
    const { data: job } = leverJob.safeParse(entry);
    return (
      job && {
        externalId: job.id,
        company: slug,
        title: job.text,
        location: join([
          job.categories?.location,
          ...(job.categories?.allLocations ?? []),
        ]),
        isRemote: job.workplaceType === 'remote',
        url: job.hostedUrl,
        description: [
          job.descriptionPlain,
          ...(job.lists ?? []).map(
            (list) => `${list.text ?? ''}\n${htmlToText(list.content ?? '')}`,
          ),
          job.additionalPlain,
        ]
          .filter(Boolean)
          .join('\n\n'),
        postedAt: isoTime(job.createdAt),
      }
    );
  },
  ashby: (entry, slug) => {
    const { data: job } = ashbyJob.safeParse(entry);
    if (!job || job.isListed === false) return undefined;
    return {
      externalId: job.id,
      company: slug,
      title: job.title,
      location: join([
        job.location,
        ...(job.secondaryLocations ?? []).map(({ location }) => location),
        job.address?.postalAddress?.addressCountry,
      ]),
      isRemote: job.isRemote ?? false,
      url: job.jobUrl,
      description: job.descriptionPlain ?? '',
      postedAt: isoTime(job.publishedAt),
    };
  },
};

export function feedUrl(source: JobSource, slug: string) {
  const name = encodeURIComponent(slug);
  return {
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${name}/jobs?content=true`,
    lever: `https://api.lever.co/v0/postings/${name}?mode=json`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${name}`,
  }[source];
}

/** Drops entries without an id, a title or a web link, and repeated ids. */
export function parseFeed(source: JobSource, slug: string, body: unknown) {
  const { data } = z
    .union([
      z.array(z.unknown()),
      z.object({ jobs: z.array(z.unknown()) }).transform(({ jobs }) => jobs),
    ])
    .safeParse(body);
  if (!data) {
    throw new AppError(
      502,
      'FEED_FAILED',
      'The job board sent data that JobPilot does not know.',
    );
  }
  const jobs = new Map<string, FeedJob>();
  for (const entry of data) {
    const job = readers[source](entry, slug);
    if (!job) continue;
    jobs.set(job.externalId, {
      ...job,
      company: oneLine(job.company).slice(0, 200),
      title: job.title.slice(0, 500),
      location: oneLine(job.location).slice(0, 500),
      description: job.description.slice(0, maxDescription).trim(),
    });
  }
  if (data.length > 0 && jobs.size === 0 && source !== 'ashby') {
    // A changed format must not look like a company with no openings.
    throw new AppError(502, 'FEED_FAILED', 'No opening could be read.');
  }
  return [...jobs.values()];
}
