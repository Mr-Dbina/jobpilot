import {
  maxDescription,
  PORTAL_POLICY,
  userStatuses,
  type Application,
} from '@jobpilot/shared';
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import { api, messageOf } from './api.ts';
import { label, portalName, safeUrl, toLocalInput } from './format.ts';
import { Notice } from './icon.tsx';
import { JobKit } from './JobKit.tsx';

export const webLink = {
  type: 'url',
  pattern: '[Hh][Tt][Tt][Pp][Ss]?://.+',
  title: 'A link that starts with http:// or https://',
  placeholder: 'https://',
  maxLength: 2000,
};

/** Field texts as the form shows them. */
const formValues = (row?: Application): Record<string, string> => ({
  portal: 'linkedin',
  external_url: '',
  job_title: row?.job_title ?? '',
  company: row?.company ?? '',
  status: row?.status ?? 'found',
  interview_at: toLocalInput(row?.interview_at ?? null),
  interview_link: row?.interview_link ?? '',
  location: row?.location ?? '',
  work_setup: row?.work_setup ?? '',
  salary: row?.salary ?? '',
  deadline: row?.deadline ?? '',
  eligibility: row?.eligibility ?? '',
  required_skills: row?.required_skills.join(', ') ?? '',
  notes: row?.notes ?? '',
  follow_up_on: row?.follow_up_on ?? '',
  job_description: row?.job_description.replace(/\r\n?/g, '\n') ?? '',
});

function toApi(name: string, value: string) {
  if (name === 'required_skills') {
    return value
      .split(',')
      .map((skill) => skill.trim())
      .filter(Boolean);
  }
  if (name === 'interview_at' && value) return new Date(value).toISOString();
  const nullable = [
    'deadline',
    'follow_up_on',
    'interview_at',
    'interview_link',
  ];
  return nullable.includes(name) && !value ? null : value;
}

/** Slide-over to edit a row, or to add one when `row` is missing. */
export function ApplicationPanel({
  row,
  draftNow = false,
  onClose,
}: {
  row: Application | undefined;
  /** Asks Claude for a cover note as soon as the panel opens. */
  draftNow?: boolean;
  /** `done` says what was saved. Empty when nothing was. */
  onClose: (done?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [start] = useState(() => formValues(row));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [drafted, setDrafted] = useState(false);
  const link = safeUrl(row?.external_url ?? null);

  // The browser keeps focus inside, closes on Escape and restores the focus.
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  // FormData turns every line break into \r\n.
  const changes = () =>
    [...new FormData(form.current!)]
      .filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      )
      .map(([name, value]) => [name, value.replaceAll('\r\n', '\n')])
      .filter(([name, value]) => value !== start[name]);
  const close = () => {
    if (changes().length === 0 || window.confirm('Discard your changes?')) {
      onClose(drafted ? 'Cover note drafted.' : undefined);
    }
  };

  async function send(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setProblem('');
    try {
      await work();
      onClose(done);
    } catch (cause) {
      setProblem(messageOf(cause));
      setBusy(false);
    }
  }

  const save = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const entries = changes();
    if (row && entries.length === 0) return close();
    const json = Object.fromEntries(
      entries.map(([name, value]) => [name, toApi(name, value)]),
    );
    void send(
      () =>
        row
          ? api(`/applications/${row.id}`, { method: 'PATCH', json })
          : api('/applications', {
              method: 'POST',
              json: { portal: start.portal, ...json },
            }),
      row ? 'Changes saved.' : 'Job added.',
    );
  };
  const remove = () => {
    if (window.confirm(`Delete "${row!.job_title}"? This cannot be undone.`)) {
      void send(
        () => api(`/applications/${row!.id}`, { method: 'DELETE' }),
        'Row deleted.',
      );
    }
  };

  const input = (name: string, text: string, props: object = {}) => (
    <Field name={name} text={text}>
      <input
        id={name}
        name={name}
        className="field"
        defaultValue={start[name]}
        maxLength={1000}
        {...props}
      />
    </Field>
  );

  return (
    <dialog
      ref={dialog}
      aria-labelledby="panel-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-[520px] border-l border-border bg-surface text-text backdrop:bg-black/60"
    >
      <form ref={form} onSubmit={save} className="flex h-full flex-col">
        <div className="border-b border-border px-4 py-4 sm:px-6">
          <h2 id="panel-title" className="wrap-anywhere text-xl font-semibold">
            {row ? row.job_title : 'Add job'}
          </h2>
          <p className="mt-1 wrap-anywhere text-muted">
            {row
              ? portalName(row)
              : 'JobPilot saves the link but never opens it.'}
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

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
          {row && (
            <JobKit
              row={row}
              draftNow={draftNow}
              hasChanges={() => changes().length > 0}
              onDrafted={() => setDrafted(true)}
            />
          )}
          {!row && (
            <>
              <Field name="portal" text="Portal">
                <select
                  id="portal"
                  name="portal"
                  className="field"
                  defaultValue={start.portal}
                >
                  {Object.entries(PORTAL_POLICY)
                    .reverse()
                    .map(([key, { name }]) => (
                      <option key={key} value={key}>
                        {name}
                      </option>
                    ))}
                </select>
              </Field>
              {input('external_url', 'Job link', {
                ...webLink,
                required: true,
              })}
            </>
          )}
          {input('job_title', 'Job title', { required: true })}
          {input('company', 'Company', { required: !row })}
          <Field name="status" text="Status">
            <select
              id="status"
              name="status"
              className="field"
              defaultValue={start.status}
            >
              {[...new Set([start.status, ...userStatuses])].map((status) => (
                <option key={status} value={status}>
                  {label(status)}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {input('interview_at', 'Interview date and time', {
              type: 'datetime-local',
            })}
            {input('interview_link', 'Interview link', webLink)}
            {input('location', 'Location')}
            {input('work_setup', 'Work setup')}
            {input('salary', 'Salary')}
            {input('deadline', 'Deadline', { type: 'date' })}
            {input('follow_up_on', 'Follow up on', { type: 'date' })}
          </div>
          {input('eligibility', 'Eligibility')}
          {input('required_skills', 'Skills, separated by commas', {
            maxLength: 2500,
          })}
          <Field name="notes" text="Notes">
            <textarea
              id="notes"
              name="notes"
              rows={4}
              className="field"
              maxLength={5000}
              defaultValue={start.notes}
            />
          </Field>
          <Field name="job_description" text="Job description">
            <textarea
              id="job_description"
              name="job_description"
              rows={6}
              className="field"
              maxLength={maxDescription}
              defaultValue={start.job_description}
            />
          </Field>
        </div>

        <div className="space-y-3 border-t border-border px-4 py-4 sm:px-6">
          {problem && <Notice tone="danger">{problem}</Notice>}
          <div className="flex gap-2">
            <button className="button button-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            {row && (
              <button
                type="button"
                className="button ml-auto text-danger hover:bg-bg"
                disabled={busy}
                onClick={remove}
              >
                Delete
              </button>
            )}
          </div>
        </div>
      </form>
    </dialog>
  );
}

export const Field = ({
  name,
  text,
  children,
}: {
  name: string;
  text: string;
  children: ReactNode;
}) => (
  <div>
    <label htmlFor={name} className="mb-1.5 block font-medium">
      {text}
    </label>
    {children}
  </div>
);
