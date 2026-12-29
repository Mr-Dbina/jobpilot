import {
  jobLevels,
  jobPlaces,
  jobSources,
  jobTopics,
  maxDescription,
  PORTAL_POLICY,
  portalOf,
  type Application,
  type DiscoveredJob,
  type JobPage,
  type Portal,
  type SyncResult,
  type WatchedCompany,
} from '@jobpilot/shared';
import { useEffect, useState, type SubmitEvent } from 'react';
import { api, messageOf, useOnline } from './api.ts';
import { ApplicationPanel, Field, webLink } from './ApplicationPanel.tsx';
import { formatDateTime, safeUrl } from './format.ts';
import { Icon, Notice } from './icon.tsx';

const pageSize = 25;
const names: Record<string, string> = {
  intern: 'Intern',
  ojt: 'OJT',
  junior: 'Junior',
  'full-stack': 'Full-stack',
  software: 'Software',
  ai: 'AI',
  react: 'React',
  typescript: 'TypeScript',
  node: 'Node',
  philippines: 'Philippines',
  remote: 'Remote',
  apac: 'APAC',
  worldwide: 'Worldwide',
};

type Opened = { row: Application; draftNow: boolean };

/** Real openings: pasted by the user, or read from public job feeds. */
export function Jobs() {
  const [open, setOpen] = useState<Opened>();
  const [message, setMessage] = useState('');
  const [reloads, setReloads] = useState(0);
  const reload = () => setReloads((count) => count + 1);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Real jobs</h1>
        <p role="status" className="mt-1 text-muted">
          {message ||
            'JobPilot never applies here. You open the listing and send the application yourself.'}
        </p>
      </div>
      <QuickAdd onSaved={setOpen} />
      <Watchlist reloads={reloads} onChange={reload} />
      <Openings reloads={reloads} onSaved={setOpen} />
      {open && (
        <ApplicationPanel
          row={open.row}
          draftNow={open.draftNow}
          onClose={(done) => {
            setOpen(undefined);
            setMessage(done || 'Saved in Applications.');
            reload();
          }}
        />
      )}
    </div>
  );
}

function QuickAdd({ onSaved }: { onSaved: (opened: Opened) => void }) {
  const [portal, setPortal] = useState<Portal>('linkedin');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const save = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const draftNow =
      (event.nativeEvent.submitter as HTMLButtonElement | null)?.value ===
      'draft';
    setBusy(true);
    setProblem('');
    api<Application>('/applications', {
      method: 'POST',
      json: Object.fromEntries(new FormData(form)),
    })
      .then(
        (row) => {
          form.reset();
          onSaved({ row, draftNow });
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setBusy(false));
  };

  const input = (name: string, text: string, props: object = {}) => (
    <Field name={`quick_${name}`} text={text}>
      <input
        id={`quick_${name}`}
        name={name}
        className="field"
        maxLength={1000}
        {...props}
      />
    </Field>
  );

  return (
    <section aria-labelledby="quick-title" className="card p-4 sm:p-6">
      <h2 id="quick-title" className="text-lg font-semibold">
        Add real job
      </h2>
      <p className="mt-1 text-muted">
        For JobStreet, Kalibrr, LinkedIn and Indeed. Paste what you see on the
        page. JobPilot does not open the link.
      </p>
      <form onSubmit={save} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {input('external_url', 'Job link', {
            ...webLink,
            required: true,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
              const found = portalOf(event.target.value.trim());
              if (found) setPortal(found);
            },
          })}
          <Field name="quick_portal" text="Portal">
            <select
              id="quick_portal"
              name="portal"
              className="field"
              value={portal}
              onChange={(event) => setPortal(event.target.value as Portal)}
            >
              {Object.entries(PORTAL_POLICY).map(([key, { name }]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          {input('job_title', 'Job title', { required: true })}
          {input('company', 'Company', { required: true })}
          {input('location', 'Location')}
        </div>
        <Field name="quick_job_description" text="Job description">
          <textarea
            id="quick_job_description"
            name="job_description"
            rows={6}
            className="field"
            maxLength={maxDescription}
            required
          />
        </Field>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <div className="flex flex-wrap gap-2">
          <button
            className="button button-primary"
            value="draft"
            disabled={busy}
          >
            Save and draft cover note
          </button>
          <button className="button" value="save" disabled={busy}>
            Save only
          </button>
        </div>
      </form>
    </section>
  );
}

function Watchlist({
  reloads,
  onChange,
}: {
  reloads: number;
  onChange: () => void;
}) {
  const online = useOnline();
  const [companies, setCompanies] = useState<WatchedCompany[]>();
  const [work, setWork] = useState<'sync' | 'edit'>();
  const [problem, setProblem] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!online) return;
    api<WatchedCompany[]>('/watchlist').then(setCompanies, (cause: unknown) =>
      setProblem(messageOf(cause)),
    );
  }, [online, reloads]);

  async function act(kind: 'sync' | 'edit', run: () => Promise<string>) {
    setWork(kind);
    setProblem('');
    setMessage('');
    try {
      setMessage(await run());
      onChange();
    } catch (cause) {
      setProblem(messageOf(cause));
    } finally {
      setWork(undefined);
    }
  }

  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    void act('edit', async () => {
      const json = Object.fromEntries(new FormData(form));
      await api('/watchlist', { method: 'POST', json });
      form.reset();
      return 'Company added. Select Sync jobs to read its openings.';
    });
  };
  const remove = (company: WatchedCompany) => {
    const question = `Stop watching ${company.slug}? Its ${company.job_count} found openings are removed. Jobs saved in Applications stay.`;
    if (!window.confirm(question)) return;
    void act('edit', async () => {
      await api(`/watchlist/${company.id}`, { method: 'DELETE' });
      return 'Company removed.';
    });
  };
  const sync = () =>
    act('sync', async () => {
      const result = await api<SyncResult>('/jobs/sync', { method: 'POST' });
      return `Synced: ${result.added} new, ${result.updated} known, ${result.removed} closed${result.failed ? `, ${result.failed} failed` : ''}.`;
    });

  return (
    <section aria-labelledby="watch-title" className="card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="watch-title" className="text-lg font-semibold">
            Companies to watch
          </h2>
          <p className="mt-1 text-muted">
            Reads the public job feeds of Greenhouse, Lever and Ashby. The name
            is the last part of the job board address, such as jobs.lever.co/
            <strong>name</strong>.
          </p>
        </div>
        <button
          type="button"
          className="button button-primary"
          disabled={work !== undefined || !companies?.length}
          onClick={() => void sync()}
        >
          {work === 'sync' ? 'Syncing…' : 'Sync jobs'}
        </button>
      </div>
      <form
        onSubmit={add}
        className="mt-4 grid items-end gap-3 sm:grid-cols-[1fr_2fr_auto]"
      >
        <Field name="watch_source" text="Job board">
          <select id="watch_source" name="source" className="field">
            {jobSources.map((source) => (
              <option key={source} value={source}>
                {PORTAL_POLICY[source].name}
              </option>
            ))}
          </select>
        </Field>
        <Field name="watch_slug" text="Company name on the board">
          <input
            id="watch_slug"
            name="slug"
            className="field"
            required
            maxLength={100}
            pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
            title="Letters, numbers, dots and dashes"
            autoComplete="off"
          />
        </Field>
        <button className="button" disabled={work !== undefined}>
          Add company
        </button>
      </form>
      <p role="status" className="mt-3 text-muted empty:hidden">
        {work === 'sync'
          ? 'One company a second, so this can take a while.'
          : message}
      </p>
      {problem && (
        <div className="mt-3">
          <Notice tone="danger">{problem}</Notice>
        </div>
      )}
      {companies && companies.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-t border-border">
          {companies.map((company) => (
            <li
              key={company.id}
              className="flex items-center justify-between gap-3 py-2"
            >
              <div className="min-w-0 wrap-anywhere">
                <span className="font-medium">{company.slug}</span>{' '}
                <span className="text-muted">
                  {PORTAL_POLICY[company.source].name} · {company.job_count}{' '}
                  openings ·{' '}
                  {company.last_synced_at
                    ? `synced ${formatDateTime(company.last_synced_at)}`
                    : 'not synced yet'}
                </span>
                {company.last_error && (
                  <p className="text-danger">{company.last_error}</p>
                )}
              </div>
              <button
                type="button"
                className="button h-8 px-3"
                disabled={work !== undefined}
                onClick={() => remove(company)}
              >
                Remove<span className="sr-only"> {company.slug}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Openings({
  reloads,
  onSaved,
}: {
  reloads: number;
  onSaved: (opened: Opened) => void;
}) {
  const online = useOnline();
  const [filters, setFilters] = useState({
    keywords: [] as string[],
    places: [] as string[],
    min_score: 0,
    page: 1,
  });
  const [result, setResult] = useState<JobPage>();
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState<number>();
  const change = (values: Partial<typeof filters>) =>
    setFilters((current) => ({ ...current, page: 1, ...values }));

  const query = new URLSearchParams({
    keywords: filters.keywords.join(','),
    places: filters.places.join(','),
    min_score: String(filters.min_score),
    page: String(filters.page),
    page_size: String(pageSize),
  }).toString();
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    api<JobPage>(`/jobs?${query}`, { signal }).then(
      (page) => {
        if (signal.aborted) return;
        setResult(page);
        setProblem('');
      },
      (cause: unknown) => {
        if (!signal.aborted) setProblem(messageOf(cause));
      },
    );
    return () => controller.abort();
  }, [query, online, reloads]);

  const save = (job: DiscoveredJob) => {
    setSaving(job.id);
    setProblem('');
    api<Application>('/applications', {
      method: 'POST',
      json: {
        portal: job.source,
        external_url: job.url,
        company: job.company,
        job_title: job.title,
        location: job.location,
        job_description: job.description,
      },
    })
      .then(
        (row) => onSaved({ row, draftNow: false }),
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setSaving(undefined));
  };

  const choices = (
    name: string,
    key: 'keywords' | 'places',
    values: readonly string[],
  ) => (
    <fieldset>
      <legend className="mb-1.5 text-xs text-muted">{name}</legend>
      <div className="flex flex-wrap gap-2">
        {values.map((value) => (
          <label
            key={value}
            className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border px-3 has-checked:border-accent has-checked:bg-surface-2"
          >
            <input
              type="checkbox"
              className="accent-accent"
              checked={filters[key].includes(value)}
              onChange={(event) =>
                change({
                  [key]: event.target.checked
                    ? [...filters[key], value]
                    : filters[key].filter((item) => item !== value),
                })
              }
            />
            {names[value]}
          </label>
        ))}
      </div>
    </fieldset>
  );
  const pageCount = Math.max(1, Math.ceil((result?.total ?? 0) / pageSize));

  return (
    <section aria-labelledby="openings-title" className="space-y-4">
      <div>
        <h2 id="openings-title" className="text-lg font-semibold">
          Found openings
        </h2>
        <p role="status" className="mt-1 text-muted">
          {result && `${result.total} of ${result.stored} openings match`}
        </p>
      </div>
      <search className="grid gap-4 lg:grid-cols-2">
        {choices('Level', 'keywords', jobLevels)}
        {choices('Place', 'places', jobPlaces)}
        {choices('Topic', 'keywords', jobTopics)}
        <div>
          <label
            htmlFor="min-score"
            className="mb-1.5 block text-xs text-muted"
          >
            Match score
          </label>
          <select
            id="min-score"
            className="field"
            value={filters.min_score}
            onChange={(event) =>
              change({ min_score: Number(event.target.value) })
            }
          >
            <option value={0}>Any</option>
            {[30, 50, 70].map((score) => (
              <option key={score} value={score}>
                {score} or more
              </option>
            ))}
          </select>
        </div>
      </search>
      {problem && <Notice tone="danger">{problem}</Notice>}
      {result?.total === 0 && (
        <div className="card px-4 py-12 text-center">
          <p className="font-medium">
            {result.stored ? 'No openings match' : 'No openings yet'}
          </p>
          <p className="mt-1 text-muted">
            {result.stored
              ? 'Change the filters.'
              : 'Add a company above and select Sync jobs.'}
          </p>
        </div>
      )}
      {result && result.items.length > 0 && (
        <ul className="card divide-y divide-border">
          {result.items.map((job) => {
            const link = safeUrl(job.url);
            return (
              <li key={job.id} className="space-y-2 px-4 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 wrap-anywhere">
                    <h3 className="font-medium">{job.title}</h3>
                    <p>{job.company}</p>
                    <p className="text-muted">
                      {[
                        job.location || 'Location not stated',
                        job.is_remote &&
                          !/remote/i.test(job.location) &&
                          'Remote',
                        PORTAL_POLICY[job.source].name,
                        job.posted_at &&
                          `posted ${formatDateTime(job.posted_at)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {link && (
                      <a
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="button h-8 px-3"
                      >
                        Open listing
                        <span className="sr-only"> {job.title} (new tab)</span>
                        <Icon name="external" />
                      </a>
                    )}
                    <button
                      type="button"
                      className="button h-8 px-3"
                      disabled={job.is_saved || saving !== undefined}
                      onClick={() => save(job)}
                    >
                      {job.is_saved ? 'Saved' : 'Save'}
                      <span className="sr-only"> {job.title}</span>
                    </button>
                  </div>
                </div>
                <p>
                  <strong className="font-semibold tabular-nums">
                    Match {job.score}
                  </strong>{' '}
                  <span className="text-muted">
                    {job.matched_skills.length > 0
                      ? `Your skills in this post: ${job.matched_skills.join(', ')}`
                      : 'None of your profile skills are in this post'}
                  </span>
                </p>
                {job.description && (
                  <details>
                    <summary className="link">Description</summary>
                    <p className="mt-2 max-h-96 overflow-y-auto whitespace-pre-wrap wrap-anywhere text-muted">
                      {job.description}
                    </p>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {pageCount > 1 && (
        <nav
          aria-label="Pages"
          className="flex items-center justify-between gap-4"
        >
          <button
            type="button"
            className="button"
            disabled={filters.page <= 1}
            onClick={() => change({ page: filters.page - 1 })}
          >
            Previous
          </button>
          <span className="text-muted">
            Page {filters.page} of {pageCount}
          </span>
          <button
            type="button"
            className="button"
            disabled={filters.page >= pageCount}
            onClick={() => change({ page: filters.page + 1 })}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}
