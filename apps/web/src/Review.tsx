import type {
  Application,
  ApplicationPage,
  Decision,
  FieldFlag,
  FilledField,
} from '@jobpilot/shared';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { api, apiFetch, messageOf, useOnline } from './api.ts';
import { portalName, safeUrl } from './format.ts';
import { Icon, Notice, StatusPill } from './icon.tsx';
import type { RunState } from './use-run.ts';

const flagTexts: Record<FieldFlag, string> = {
  no_answer: 'No saved answer',
  does_not_fit: 'Your saved answer does not fit this field',
  changed_by_page: 'The page changed this value',
  upload_blocked:
    'This portal uploads the CV before you submit. JobPilot blocked that.',
};

const busyTexts: Record<Decision, string> = {
  approve_submit: 'Submitting…',
  skip: 'Skipping…',
  focus_browser: 'Opening…',
  refill: 'Filling in…',
};

const doneTexts: Record<Decision, string> = {
  approve_submit: 'Submitted and marked as applied:',
  skip: 'Skipped:',
  focus_browser: 'Shown in the Chromium window:',
  refill: 'Filled in again. Check it before you approve:',
};

type Props = {
  run: RunState['run'];
  go: (event: MouseEvent<HTMLAnchorElement>) => void;
  onCount: (count: number) => void;
};

export function Review({ run, go, onCount }: Props) {
  const online = useOnline();
  const [rows, setRows] = useState<Application[]>();
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [problem, setProblem] = useState({ id: '', text: '' });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<Decision>();
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    try {
      // The API gives at most 100 rows, and a run prepares at most 20.
      const [waiting, drafts] = await Promise.all(
        ['needs_review', 'draft'].map((status) =>
          api<ApplicationPage>(`/applications?status=${status}&page_size=100`),
        ),
      );
      setRows([
        ...waiting.items,
        // A draft without fields is one that a run never filled in.
        ...drafts.items.filter((row) => row.filled_fields.length > 0),
      ]);
      onCount(waiting.total);
      setError('');
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, [onCount]);

  useEffect(() => {
    if (online) void load();
    // Each prepared form changes the count.
  }, [online, load, run?.jobs_found_count, run?.status]);

  const row = rows?.find(({ id }) => id === selectedId) ?? rows?.[0];

  async function decide(action: Decision) {
    if (!row) return;
    setBusy(action);
    setProblem({ id: '', text: '' });
    setMessage('');
    try {
      await api(`/applications/${row.id}/decision`, {
        method: 'POST',
        json: { action },
      });
      setMessage(`${doneTexts[action]} ${row.job_title}`);
      if (action === 'approve_submit' || action === 'skip') {
        setSelectedId('');
        heading.current?.focus();
      }
    } catch (cause) {
      setSelectedId(row.id);
      setProblem({ id: row.id, text: messageOf(cause) });
    } finally {
      await load();
      setBusy(undefined);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-2xl font-semibold outline-none"
        >
          Review queue
        </h1>
        <p className="mt-1 text-muted">
          Nothing is sent until you approve it here. One approval sends one
          application.
        </p>
      </div>

      <p role="status" className={message ? 'wrap-anywhere' : 'sr-only'}>
        {message}
      </p>
      {error && (
        <Notice tone="danger">
          {error}{' '}
          <button type="button" className="link" onClick={() => void load()}>
            Try again
          </button>
        </Notice>
      )}
      {!rows && !error && (
        <p role="status" className="card py-12 text-center text-muted">
          Loading the queue…
        </p>
      )}
      {rows?.length === 0 && (
        <div className="card px-4 py-12 text-center">
          <p className="font-medium">Nothing to review</p>
          <p className="mt-1 text-muted">
            Start a run in{' '}
            <a href="/" onClick={go} className="link text-text">
              Prepare mode
            </a>{' '}
            to fill in application forms.
          </p>
        </div>
      )}
      {rows && row && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
          <ul aria-label="Applications to review" className="card">
            {rows.map((item) => (
              <li
                key={item.id}
                className="border-b border-border last:border-0"
              >
                <button
                  type="button"
                  aria-current={item.id === row.id ? 'true' : undefined}
                  disabled={busy !== undefined}
                  onClick={() => setSelectedId(item.id)}
                  className="w-full border-l-2 border-transparent px-4 py-3 text-left hover:bg-surface-2 aria-[current]:border-accent aria-[current]:bg-surface-2"
                >
                  <span className="block wrap-anywhere font-medium">
                    {item.job_title}
                  </span>
                  <span className="block wrap-anywhere text-xs text-muted">
                    {item.company || 'Company not stated'}
                    {' · '}
                    {summary(item)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Detail
            key={row.id}
            row={row}
            busy={busy}
            problem={problem.id === row.id ? problem.text : ''}
            onDecide={(action) => void decide(action)}
          />
        </div>
      )}
    </div>
  );
}

function summary(row: Application) {
  if (row.status === 'draft') return 'Form lost';
  const flagged = row.filled_fields.filter((field) => field.flag).length;
  return flagged ? `${flagged} to check` : 'Ready';
}

function Detail({
  row,
  busy,
  problem,
  onDecide,
}: {
  row: Application;
  busy: Decision | undefined;
  problem: string;
  onDecide: (action: Decision) => void;
}) {
  const link = safeUrl(row.external_url);
  const isLost = row.status === 'draft';
  const missing = row.filled_fields.filter(
    (field) => field.required && !field.value,
  );
  const needsUpload = row.filled_fields.some(
    (field) => field.flag === 'upload_blocked',
  );
  const action = (name: Decision, text: string, primary = false) => (
    <button
      type="button"
      className={`button ${primary ? 'button-primary' : ''}`}
      disabled={
        busy !== undefined || (name === 'approve_submit' && needsUpload)
      }
      onClick={() => onDecide(name)}
    >
      {busy === name ? busyTexts[name] : text}
    </button>
  );
  // The error of the last click says the same as the saved one, or more.
  const failure = problem || row.review_error;

  return (
    <section aria-labelledby="review-title" className="card min-w-0">
      <div className="space-y-4 border-b border-border p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="review-title"
              className="wrap-anywhere text-xl font-semibold"
            >
              {row.job_title}
            </h2>
            <p className="mt-1 wrap-anywhere text-muted">
              {row.company || 'Company not stated'} · {portalName(row)}
              {link && (
                <>
                  {' · '}
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="link text-text"
                  >
                    Open listing<span className="sr-only"> (new tab)</span>
                  </a>
                </>
              )}
            </p>
          </div>
          <StatusPill status={row.status}>
            {isLost ? 'Form lost' : 'Needs review'}
          </StatusPill>
        </div>

        {failure && <Notice tone="danger">{failure}</Notice>}
        {!isLost && needsUpload && (
          <Notice tone="warning">
            This portal needs the CV uploaded before the form is sent, so
            JobPilot cannot send it. Open the listing and apply there yourself.
          </Notice>
        )}
        {!isLost && !needsUpload && missing.length > 0 && (
          <Notice tone="warning">
            Required and empty: {missing.map((f) => f.label).join(', ')}. Select
            Focus browser, fill it in there, then select Approve &amp; submit.
            You see the new values before anything is sent.
          </Notice>
        )}

        <div className="flex flex-wrap gap-2">
          {isLost ? (
            action('refill', 'Fill again', true)
          ) : (
            <>
              {action('approve_submit', 'Approve & submit', true)}
              {action('focus_browser', 'Focus browser')}
            </>
          )}
          {action('skip', 'Skip')}
        </div>
        {row.form_target && (
          <p className="wrap-anywhere text-xs text-muted">
            Sends to{' '}
            <span className="font-mono">
              {row.form_target.replace(/^POST /, '')}
            </span>
          </p>
        )}
      </div>

      <div className="grid gap-6 p-4 sm:p-5 xl:grid-cols-2">
        <Fields fields={row.filled_fields} />
        {row.has_screenshot && <Screenshot row={row} />}
      </div>
    </section>
  );
}

const sourceKinds = {
  profile: 'Profile: ',
  qa: 'Q&A: ',
  cv: '',
  browser: '',
};

const Fields = ({ fields }: { fields: FilledField[] }) => (
  <div className="min-w-0">
    <h3 className="mb-2 font-medium">Filled fields</h3>
    <dl className="border-t border-border">
      {fields.map((field) => (
        <div key={field.index} className="border-b border-border py-2.5">
          <dt className="wrap-anywhere text-xs text-muted">
            {field.label.replace(/\s*\*$/, '')}
            {field.required && ' (required)'}
          </dt>
          <dd className="mt-0.5 whitespace-pre-line wrap-anywhere">
            {field.value || <span className="text-muted">Empty</span>}
          </dd>
          {(field.flag || field.source || field.value) && (
            <dd className="mt-1 flex items-start gap-1.5 text-xs text-muted">
              {field.flag && (
                <Icon name="warn" className="size-3.5 text-warning" />
              )}
              <span className="wrap-anywhere">
                {field.flag
                  ? flagTexts[field.flag]
                  : field.source
                    ? sourceKinds[field.source.kind] + field.source.label
                    : 'Already on the page'}
              </span>
            </dd>
          )}
        </div>
      ))}
    </dl>
  </div>
);

/** Fetched with the token, so a plain image address cannot be used (ADR-6). */
function Screenshot({ row }: { row: Application }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let current = '';
    apiFetch(`/applications/${row.id}/screenshot`, {
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error('No screenshot');
        return response.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        current = URL.createObjectURL(blob);
        setUrl(current);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      URL.revokeObjectURL(current);
    };
  }, [row.id, row.updated_at]);

  return (
    <div className="min-w-0">
      <h3 className="mb-2 font-medium">
        {row.status === 'draft' ? 'The lost form' : 'The form in the browser'}
      </h3>
      {failed && <p className="text-muted">The screenshot did not load.</p>}
      {!failed && !url && (
        <p role="status" className="text-muted">
          Loading the screenshot…
        </p>
      )}
      {!failed && url && (
        <a href={url} target="_blank" rel="noopener noreferrer">
          <img
            src={url}
            alt={`Filled application form for ${row.job_title}`}
            className="w-full rounded-md border border-border"
          />
          <span className="sr-only">Open full size (new tab)</span>
        </a>
      )}
    </div>
  );
}
