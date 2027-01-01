import {
  applicationStatuses,
  PORTAL_POLICY,
  type Application,
  type ApplicationPage,
} from '@jobpilot/shared';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { api, apiFetch, messageOf, read, useOnline } from './api.ts';
import { ApplicationPanel } from './ApplicationPanel.tsx';
import {
  formatDate,
  formatDateTime,
  label,
  portalName,
  safeUrl,
} from './format.ts';
import { Icon, Notice, StatusPill } from './icon.tsx';
import type { RunState } from './use-run.ts';

const pageSize = 25;
const sorts = {
  updated_at: 'Last changed',
  deadline: 'Deadline, soonest first',
  company: 'Company, A to Z',
  job_title: 'Job title, A to Z',
};

type Props = {
  /** Shows only the rows of this run. */
  runId: string | null;
  run: RunState['run'];
  go: (event: MouseEvent<HTMLAnchorElement>) => void;
};

export function Applications({ runId, run, go }: Props) {
  const online = useOnline();
  const [text, setText] = useState('');
  const [filters, setFilters] = useState({
    q: '',
    status: '',
    portal: '',
    sort: 'updated_at',
    page: 1,
  });
  const [result, setResult] = useState<ApplicationPage>();
  const [error, setError] = useState('');
  const [reloads, setReloads] = useState(0);
  const [open, setOpen] = useState<Application | 'new'>();
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const exportUrls = useRef<string[]>([]);

  const change = (values: Partial<typeof filters>) =>
    setFilters((current) => ({ ...current, page: 1, ...values }));
  const reload = () => setReloads((count) => count + 1);

  useEffect(
    () => () => {
      for (const url of exportUrls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  useEffect(() => {
    const timer = setTimeout(
      () =>
        setFilters((current) =>
          current.q === text.trim()
            ? current
            : { ...current, q: text.trim(), page: 1 },
        ),
      250,
    );
    return () => clearTimeout(timer);
  }, [text]);

  const query = new URLSearchParams(
    Object.entries({
      ...filters,
      page: String(filters.page),
      page_size: String(pageSize),
      run_id: runId ?? '',
    }).filter(([, value]) => value),
  ).toString();

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    api<ApplicationPage>(`/applications?${query}`, {
      signal: controller.signal,
    }).then(
      (page) => {
        if (controller.signal.aborted) return;
        setResult(page);
        setError('');
        // The last row of the last page was deleted.
        if (page.items.length === 0 && page.total > 0) {
          setFilters((current) => ({
            ...current,
            page: Math.ceil(page.total / pageSize),
          }));
        }
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(cause));
      },
    );
    return () => controller.abort();
    // A run that saves an opening also refreshes the list.
  }, [query, online, reloads, run?.jobs_found_count]);

  const filtered = Boolean(
    filters.q || filters.status || filters.portal || runId,
  );
  const pageCount = Math.max(1, Math.ceil((result?.total ?? 0) / pageSize));

  const exportCsv = () => {
    const exportQuery = new URLSearchParams(
      Object.entries({
        q: filters.q,
        status: filters.status,
        portal: filters.portal,
        sort: filters.sort,
        run_id: runId ?? '',
      }).filter(([, value]) => value),
    ).toString();
    setExporting(true);
    setError('');
    apiFetch(
      `/applications/export.csv${exportQuery ? `?${exportQuery}` : ''}`,
    )
      .then(async (response) => {
        if (!response.ok) await read(response);
        return response.blob();
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        exportUrls.current.push(url);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'jobpilot-applications.csv';
        document.body.append(link);
        link.click();
        link.remove();
      })
      .catch((cause: unknown) => setError(messageOf(cause)))
      .finally(() => setExporting(false));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Applications</h1>
          <p role="status" className="mt-1 text-muted">
            {message && `${message} `}
            {result &&
              `${result.total} ${result.total === 1 ? 'row' : 'rows'}${filtered ? ' match' : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="button"
            onClick={exportCsv}
            disabled={exporting}
          >
            <Icon name="download" className="hidden sm:block" />
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={() => setOpen('new')}
          >
            Add job
          </button>
        </div>
      </div>

      <search className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_1fr_1fr_1fr]">
        <div>
          <label htmlFor="search" className="mb-1.5 block text-xs text-muted">
            Search
          </label>
          <input
            id="search"
            type="search"
            className="field"
            maxLength={200}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Title, company, place, skill or note"
          />
        </div>
        <Select
          id="status-filter"
          name="Status"
          value={filters.status}
          onChange={(status) => change({ status })}
          options={[
            ['', 'All statuses'],
            ...applicationStatuses.map((value) => [value, label(value)]),
          ]}
        />
        <Select
          id="portal-filter"
          name="Portal"
          value={filters.portal}
          onChange={(portal) => change({ portal })}
          options={[
            ['', 'All portals'],
            ...Object.entries(PORTAL_POLICY).map(([key, { name }]) => [
              key,
              name,
            ]),
          ]}
        />
        <Select
          id="sort"
          name="Sort by"
          value={filters.sort}
          onChange={(sort) => change({ sort })}
          options={Object.entries(sorts)}
        />
      </search>

      {runId && (
        <p>
          Showing one run only.{' '}
          <a href="/applications" onClick={go} className="link">
            Show all rows
          </a>
        </p>
      )}
      {error && (
        <Notice tone="danger">
          {error}{' '}
          <button type="button" className="link" onClick={reload}>
            Try again
          </button>
        </Notice>
      )}
      {!result && !error && (
        <p role="status" className="card py-12 text-center text-muted">
          Loading applications…
        </p>
      )}
      {result?.total === 0 && (
        <div className="card px-4 py-12 text-center">
          <p className="font-medium">
            {filtered ? 'No rows match' : 'No applications yet'}
          </p>
          <p className="mt-1 text-muted">
            {filtered
              ? 'Change the search or the filters.'
              : 'Start a run in the console, or add a job yourself.'}
          </p>
        </div>
      )}
      {result && result.items.length > 0 && (
        <Table rows={result.items} onOpen={setOpen} />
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

      {open && (
        <ApplicationPanel
          row={open === 'new' ? undefined : open}
          onClose={(done) => {
            setOpen(undefined);
            if (!done) return;
            setMessage(done);
            reload();
          }}
        />
      )}
    </div>
  );
}

function Select({
  id,
  name,
  value,
  onChange,
  options,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: string[][];
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs text-muted">
        {name}
      </label>
      <select
        id={id}
        className="field"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

// Narrow screens hide columns. The panel always shows every field.
const wide = 'hidden lg:table-cell';
const medium = 'hidden md:table-cell';

function Table({
  rows,
  onOpen,
}: {
  rows: Application[];
  onOpen: (row: Application) => void;
}) {
  const none = <span className="text-muted">Not stated</span>;
  return (
    <div className="card overflow-hidden">
      <table className="w-full text-left">
        <caption className="sr-only">Saved applications</caption>
        <thead className="border-b border-border text-xs text-muted">
          <tr className="*:px-3 *:py-3 *:font-medium sm:*:px-4">
            <th scope="col">Job</th>
            <th scope="col" className={wide}>
              Location
            </th>
            <th scope="col" className={medium}>
              Salary
            </th>
            <th scope="col" className={medium}>
              Deadline
            </th>
            <th scope="col">Status</th>
            <th scope="col" className="hidden sm:table-cell">
              Link
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const link = safeUrl(row.external_url);
            return (
              <tr
                key={row.id}
                className="border-b border-border align-top *:px-3 *:py-3 last:border-0 sm:*:px-4"
              >
                <td className="wrap-anywhere">
                  <button
                    type="button"
                    className="link text-left font-medium"
                    onClick={() => onOpen(row)}
                  >
                    {row.job_title}
                    <span className="sr-only">, edit</span>
                  </button>
                  <p>{row.company || none}</p>
                  <p className="mt-0.5 text-xs text-muted">{portalName(row)}</p>
                </td>
                <td className={`${wide} wrap-anywhere`}>
                  {row.location || none}
                  <p className="text-xs text-muted">{row.work_setup}</p>
                </td>
                <td className={`${medium} wrap-anywhere`}>
                  {row.salary || none}
                </td>
                <td className={`${medium} whitespace-nowrap`}>
                  {row.deadline ? formatDate(row.deadline) : none}
                </td>
                <td>
                  <StatusPill status={row.status}>
                    {label(row.status)}
                  </StatusPill>
                  {row.status === 'interview' && row.interview_at && (
                    <p className="mt-1.5 text-xs text-muted">
                      {formatDateTime(row.interview_at)}
                    </p>
                  )}
                  {row.follow_up_on && (
                    <p className="mt-1.5 text-xs text-muted">
                      Follow up {formatDate(row.follow_up_on)}
                    </p>
                  )}
                </td>
                <td className="hidden sm:table-cell">
                  {link ? (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="link inline-flex items-center gap-1.5"
                    >
                      Open
                      <span className="sr-only">
                        {' '}
                        {row.job_title} (new tab)
                      </span>
                      <Icon name="external" />
                    </a>
                  ) : (
                    <span className="text-muted">No web link</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
