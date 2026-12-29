import type { Application } from '@jobpilot/shared';
import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from './api.ts';
import { Notice } from './icon.tsx';

function CopyButton({ text, name }: { text: string; name: string }) {
  const [state, setState] = useState('Copy');
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setState('Copied'),
      () => setState('Copy failed'),
    );
  return (
    <button
      type="button"
      className="button h-8 shrink-0 px-3"
      onClick={() => void copy()}
    >
      <span aria-live="polite">{state}</span>
      <span className="sr-only"> {name}</span>
    </button>
  );
}

const List = ({ name, items }: { name: string; items: string[] }) => (
  <div>
    <h4 className="text-xs text-muted">{name}</h4>
    {items.length === 0 ? (
      <p>None found</p>
    ) : (
      <ul className="list-disc pl-5 wrap-anywhere">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    )}
  </div>
);

/** Fit, cover note and answers for one saved job. All of it is plain text. */
export function JobKit({
  row,
  draftNow,
  hasChanges,
  onDrafted,
}: {
  row: Application;
  /** Starts a draft when the panel opens. */
  draftNow: boolean;
  hasChanges: () => boolean;
  onDrafted: () => void;
}) {
  const [kit, setKit] = useState(row.kit);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const started = useRef(false);

  const draft = () => {
    if (hasChanges()) {
      setProblem('Save your changes first, so Claude reads the new text.');
      return;
    }
    setBusy(true);
    setProblem('');
    api<Application>(`/applications/${row.id}/kit`, { method: 'POST' })
      .then(
        (updated) => {
          setKit(updated.kit);
          onDrafted();
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    if (!draftNow || started.current) return;
    started.current = true;
    draft();
  });

  return (
    <section aria-labelledby="kit-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="kit-title" className="font-semibold">
          Fit and cover note
        </h3>
        <button
          type="button"
          className="button"
          disabled={busy || !row.job_description}
          onClick={draft}
        >
          {busy ? 'Drafting…' : kit ? 'Draft again' : 'Draft with Claude'}
        </button>
      </div>
      <p role="status" className="text-muted">
        {busy
          ? 'Claude compares the job with your profile. This can take a minute.'
          : !row.job_description
            ? 'Paste the job description below and save it first.'
            : !kit
              ? 'One Claude call. Your name, email and phone are left out.'
              : 'Check every claim before you use these texts.'}
      </p>
      {problem && <Notice tone="danger">{problem}</Notice>}
      {kit && (
        <>
          <p className="wrap-anywhere">
            <strong className="font-semibold tabular-nums">
              Fit {kit.fit_score} of 100.
            </strong>{' '}
            {kit.fit_reason}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <List name="Mismatches" items={kit.mismatches} />
            <List name="Missing skills" items={kit.missing_skills} />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <h4 className="font-medium">Cover note</h4>
              <CopyButton text={kit.cover_note} name="cover note" />
            </div>
            <p className="rounded-md border border-border bg-bg p-3 whitespace-pre-wrap wrap-anywhere">
              {kit.cover_note}
            </p>
          </div>
          {kit.answers.map(({ question, answer }) => (
            <div key={question}>
              <div className="mb-1.5 flex items-start justify-between gap-3">
                <h4 className="font-medium wrap-anywhere">{question}</h4>
                <CopyButton text={answer} name={`answer to ${question}`} />
              </div>
              <p className="whitespace-pre-wrap wrap-anywhere text-muted">
                {answer}
              </p>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
