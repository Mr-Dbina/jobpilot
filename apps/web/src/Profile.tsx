import type { Profile, Snippet } from '@jobpilot/shared';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { api, apiFetch, messageOf, read, useOnline } from './api.ts';
import { Field } from './ApplicationPanel.tsx';
import { Icon, Notice } from './icon.tsx';

const text = (data: FormData, name: string) => {
  const value = data.get(name);
  return typeof value === 'string' ? value.replaceAll('\r\n', '\n') : '';
};

const lines = (data: FormData, name: string) =>
  text(data, name)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Profile fields, CV upload and saved answers live in the API; this is the page. */
export function Profile() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Profile</h1>
        <p className="mt-1 text-muted">
          Your details for job matches, cover notes and forms. Saved only on
          this computer.
        </p>
      </div>
      <ProfileEditor />
      <SnippetEditor />
    </div>
  );
}

function ProfileEditor() {
  const online = useOnline();
  const [profile, setProfile] = useState<Profile>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    api<Profile>('/profile', { signal: controller.signal }).then(
      (data) => {
        if (controller.signal.aborted) return;
        setProfile(data);
        setError('');
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setError(messageOf(cause));
      },
    );
    return () => controller.abort();
  }, [online]);

  if (error && !profile) return <Notice tone="danger">{error}</Notice>;
  if (!profile) {
    return (
      <p role="status" className="card py-12 text-center text-muted">
        Loading profile…
      </p>
    );
  }
  return (
    <>
      <ProfileForm profile={profile} onSaved={setProfile} />
      <CvSection profile={profile} onUploaded={setProfile} />
    </>
  );
}

function ProfileForm({
  profile,
  onSaved,
}: {
  profile: Profile;
  onSaved: (profile: Profile) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [message, setMessage] = useState('');

  const save = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const hours = text(data, 'target_hours').trim();
    setBusy(true);
    setProblem('');
    setMessage('');
    api<Profile>('/profile', {
      method: 'PUT',
      json: {
        full_name: text(data, 'full_name'),
        email: text(data, 'email'),
        phone: text(data, 'phone'),
        location: text(data, 'location'),
        summary: text(data, 'summary'),
        skills: lines(data, 'skills'),
        links: lines(data, 'links'),
        target_hours: hours === '' ? null : Number(hours),
        preferred_setup: text(data, 'preferred_setup'),
        cv_text: text(data, 'cv_text'),
      },
    })
      .then(
        (saved) => {
          onSaved(saved);
          setMessage('Profile saved.');
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section aria-labelledby="profile-form-title" className="card p-4 sm:p-6">
      <h2 id="profile-form-title" className="text-lg font-semibold">
        Your details
      </h2>
      <p className="mt-1 text-muted">
        Match scores and drafts use these fields. Missing details stay empty.
      </p>
      <form onSubmit={save} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="full_name" text="Full name">
            <input
              id="full_name"
              name="full_name"
              className="field"
              maxLength={200}
              defaultValue={profile.full_name}
              autoComplete="name"
            />
          </Field>
          <Field name="email" text="Email">
            <input
              id="email"
              name="email"
              type="email"
              className="field"
              maxLength={254}
              defaultValue={profile.email}
              autoComplete="email"
            />
          </Field>
          <Field name="phone" text="Phone">
            <input
              id="phone"
              name="phone"
              type="tel"
              className="field"
              maxLength={50}
              defaultValue={profile.phone}
              autoComplete="tel"
            />
          </Field>
          <Field name="location" text="Location">
            <input
              id="location"
              name="location"
              className="field"
              maxLength={200}
              defaultValue={profile.location}
              placeholder="City and province"
            />
          </Field>
          <Field name="target_hours" text="OJT hours needed">
            <input
              id="target_hours"
              name="target_hours"
              type="number"
              min={1}
              step={1}
              className="field"
              defaultValue={profile.target_hours ?? ''}
              placeholder="520"
            />
          </Field>
          <Field name="preferred_setup" text="Preferred setup">
            <input
              id="preferred_setup"
              name="preferred_setup"
              className="field"
              maxLength={200}
              defaultValue={profile.preferred_setup}
              placeholder="Remote, hybrid or on-site"
            />
          </Field>
        </div>
        <Field name="summary" text="Summary">
          <textarea
            id="summary"
            name="summary"
            rows={4}
            className="field"
            maxLength={5000}
            defaultValue={profile.summary}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="skills" text="Skills, one per line">
            <textarea
              id="skills"
              name="skills"
              rows={4}
              className="field"
              defaultValue={profile.skills.join('\n')}
            />
          </Field>
          <Field name="links" text="Links, one per line">
            <textarea
              id="links"
              name="links"
              rows={4}
              className="field"
              defaultValue={profile.links.join('\n')}
              placeholder="https://"
            />
          </Field>
        </div>
        <Field name="cv_text" text="CV text">
          <textarea
            id="cv_text"
            name="cv_text"
            rows={10}
            className="field"
            maxLength={100_000}
            defaultValue={profile.cv_text}
            placeholder="Paste your CV text here"
          />
        </Field>
        <p className="text-muted">
          Cover notes get the first 15,000 characters of the CV text, with your
          name, email and phone removed.
        </p>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <div className="flex flex-wrap items-center gap-3">
          <button className="button button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save profile'}
          </button>
          <p role="status" className="text-muted empty:hidden">
            {message}
          </p>
        </div>
      </form>
    </section>
  );
}

function CvSection({
  profile,
  onUploaded,
}: {
  profile: Profile;
  onUploaded: (profile: Profile) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const upload = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const file = input.current?.files?.[0];
    if (!file) {
      setProblem('Choose a PDF file first.');
      return;
    }
    setBusy(true);
    setProblem('');
    setMessage('');
    apiFetch('/profile/cv', {
      method: 'POST',
      headers: {
        'content-type': 'application/pdf',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    })
      .then((response) => read<Profile>(response))
      .then(
        (saved) => {
          onUploaded(saved);
          setMessage('CV uploaded.');
          if (input.current) input.current.value = '';
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section aria-labelledby="cv-title" className="card p-4 sm:p-6">
      <h2 id="cv-title" className="text-lg font-semibold">
        CV upload
      </h2>
      <p className="mt-1 text-muted">
        Upload a PDF up to 5 MB. It stays on this computer.
      </p>
      <div className="mt-4 space-y-4">
        <CvLink profile={profile} />
        <form onSubmit={upload} className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="cv-file" className="mb-1.5 block font-medium">
              CV file
            </label>
            <input
              id="cv-file"
              ref={input}
              type="file"
              accept="application/pdf"
              className="field h-auto py-2"
            />
          </div>
          <button className="button" disabled={busy}>
            {busy ? 'Uploading…' : 'Upload CV'}
          </button>
        </form>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <p role="status" className="text-muted empty:hidden">
          {message}
        </p>
      </div>
    </section>
  );
}

/** Fetched with the token, so a plain link address cannot be used (ADR-6). */
function CvLink({ profile }: { profile: Profile }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!profile.cv_file_name) return;
    const controller = new AbortController();
    let current = '';
    apiFetch('/profile/cv', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('No CV');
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
  }, [profile.cv_file_name, profile.updated_at]);

  if (!profile.cv_file_name) {
    return <p className="text-muted">No CV file stored.</p>;
  }
  return (
    <div className="min-w-0">
      <p className="font-medium wrap-anywhere">{profile.cv_file_name}</p>
      {failed && <p className="mt-1 text-muted">The CV could not be loaded.</p>}
      {!failed && !url && (
        <p role="status" className="mt-1 text-muted">
          Loading CV…
        </p>
      )}
      {!failed && url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="link mt-1 inline-flex items-center gap-1.5"
        >
          View CV
          <span className="sr-only">
            {' '}
            {profile.cv_file_name} (new tab)
          </span>
          <Icon name="external" />
        </a>
      )}
    </div>
  );
}

function SnippetEditor() {
  const online = useOnline();
  const [snippets, setSnippets] = useState<Snippet[]>();
  const [editing, setEditing] = useState<Snippet | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    api<Snippet[]>('/qa-snippets', { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setSnippets(data);
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setProblem(messageOf(cause));
      },
    );
    return () => controller.abort();
  }, [online]);

  const save = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const json = {
      question_pattern: text(data, 'question_pattern'),
      answer_text: text(data, 'answer_text'),
    };
    setBusy(true);
    setProblem('');
    setMessage('');
    const request = editing
      ? api<Snippet>(`/qa-snippets/${editing.id}`, { method: 'PUT', json })
      : api<Snippet>('/qa-snippets', { method: 'POST', json });
    request
      .then(
        (saved) => {
          if (editing) {
            setSnippets((current) =>
              current?.map((row) => (row.id === saved.id ? saved : row)),
            );
            setEditing(null);
            setMessage('Answer saved.');
          } else {
            setSnippets((current) => [...(current ?? []), saved]);
            form.reset();
            setMessage('Answer added.');
          }
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setBusy(false));
  };

  const remove = (snippet: Snippet) => {
    const question = `Delete "${snippet.question_pattern}"? This cannot be undone.`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setProblem('');
    setMessage('');
    api(`/qa-snippets/${snippet.id}`, { method: 'DELETE' })
      .then(
        () => {
          setSnippets((current) =>
            current?.filter((row) => row.id !== snippet.id),
          );
          if (editing?.id === snippet.id) setEditing(null);
          setMessage('Answer deleted.');
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section aria-labelledby="qa-title" className="card p-4 sm:p-6">
      <h2 id="qa-title" className="text-lg font-semibold">
        Q&amp;A snippets
      </h2>
      <p className="mt-1 text-muted">
        Answers for screening questions. Claude sees the question, not the
        answer.
      </p>
      <form
        key={editing ? editing.id : 'new'}
        onSubmit={save}
        className="mt-4 space-y-4"
      >
        <h3 className="font-medium">
          {editing ? 'Edit answer' : 'Add answer'}
        </h3>
        <Field name="question_pattern" text="Question pattern">
          <input
            id="question_pattern"
            name="question_pattern"
            className="field"
            maxLength={1000}
            required
            defaultValue={editing?.question_pattern ?? ''}
            placeholder="When can you start?"
          />
        </Field>
        <Field name="answer_text" text="Answer">
          <textarea
            id="answer_text"
            name="answer_text"
            rows={3}
            className="field"
            maxLength={5000}
            required
            defaultValue={editing?.answer_text ?? ''}
          />
        </Field>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <div className="flex flex-wrap items-center gap-3">
          <button className="button button-primary" disabled={busy}>
            {busy
              ? editing
                ? 'Saving…'
                : 'Adding…'
              : editing
                ? 'Save answer'
                : 'Add answer'}
          </button>
          {editing && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              Cancel
            </button>
          )}
          <p role="status" className="text-muted empty:hidden">
            {message}
          </p>
        </div>
      </form>
      {snippets && snippets.length > 0 && (
        <ul className="mt-6 divide-y divide-border border-t border-border">
          {snippets.map((snippet) => (
            <li
              key={snippet.id}
              className="flex flex-wrap items-start justify-between gap-3 py-3"
            >
              <div className="min-w-0 flex-1 basis-64 wrap-anywhere">
                <p className="font-medium">{snippet.question_pattern}</p>
                <p className="mt-1 whitespace-pre-wrap text-muted">
                  {snippet.answer_text}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="button h-8 px-3"
                  disabled={busy}
                  onClick={() => {
                    setEditing(snippet);
                    setProblem('');
                    setMessage('');
                  }}
                >
                  Edit
                  <span className="sr-only"> {snippet.question_pattern}</span>
                </button>
                <button
                  type="button"
                  className="button h-8 px-3 text-danger hover:bg-bg"
                  disabled={busy}
                  onClick={() => remove(snippet)}
                >
                  Delete
                  <span className="sr-only"> {snippet.question_pattern}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {snippets && snippets.length === 0 && (
        <p className="mt-4 text-muted">No saved answers yet.</p>
      )}
    </section>
  );
}
