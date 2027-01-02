import type {
  BrowserStatus,
  BrowserState,
  ClaudeStatus,
  Settings as SettingsData,
} from '@jobpilot/shared';
import { useCallback, useEffect, useState, type SubmitEvent } from 'react';
import { api, messageOf, useOnline } from './api.ts';
import { Field } from './ApplicationPanel.tsx';
import { Icon, Notice } from './icon.tsx';

type Theme = SettingsData['theme'];

type Draft = {
  default_max_jobs: string;
  default_max_steps_per_job: string;
  action_delay_min_ms: string;
  action_delay_max_ms: string;
  theme: Theme;
  notifications_enabled: boolean;
};

const draftOf = (settings: SettingsData): Draft => ({
  default_max_jobs: String(settings.default_max_jobs),
  default_max_steps_per_job: String(settings.default_max_steps_per_job),
  action_delay_min_ms: String(settings.action_delay_min_ms),
  action_delay_max_ms: String(settings.action_delay_max_ms),
  theme: settings.theme,
  notifications_enabled: settings.notifications_enabled,
});

export function Settings({
  theme,
  onThemeChange,
}: {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="mt-1 text-muted">
          Defaults for runs, browser sign-in, Claude health and appearance.
          Saved only on this computer.
        </p>
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Defaults theme={theme} onThemeChange={onThemeChange} />
        <Health />
      </div>
    </div>
  );
}

function Defaults({
  theme,
  onThemeChange,
}: {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const online = useOnline();
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    api<SettingsData>('/settings', { signal: controller.signal }).then(
      (settings) => {
        if (controller.signal.aborted) return;
        setDraft(draftOf(settings));
        setProblem('');
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setProblem(messageOf(cause));
      },
    );
    return () => controller.abort();
  }, [online]);

  const save = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setProblem('');
    setMessage('');
    api<SettingsData>('/settings', {
      method: 'PUT',
      json: {
        default_max_jobs: Number(draft.default_max_jobs),
        default_max_steps_per_job: Number(draft.default_max_steps_per_job),
        action_delay_min_ms: Number(draft.action_delay_min_ms),
        action_delay_max_ms: Number(draft.action_delay_max_ms),
        theme: draft.theme,
        notifications_enabled: draft.notifications_enabled,
      },
    })
      .then(
        (saved) => {
          setDraft(draftOf(saved));
          onThemeChange(saved.theme);
          setMessage('Settings saved.');
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => setBusy(false));
  };

  if (!draft) {
    return errorNotice(problem, 'Loading settings…');
  }

  const update = (values: Partial<Draft>) => {
    if (draft) setDraft({ ...draft, ...values });
  };

  return (
    <section aria-labelledby="defaults-title" className="card p-4 sm:p-6">
      <h2 id="defaults-title" className="text-lg font-semibold">
        Run defaults and appearance
      </h2>
      <p className="mt-1 text-muted">
        These limits protect portal accounts from too much activity. The theme
        applies across the app when saved.
      </p>
      <form onSubmit={save} noValidate className="mt-4 space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Field name="default_max_jobs" text="Default max jobs">
              <input
                id="default_max_jobs"
                name="default_max_jobs"
                type="number"
                min={1}
                max={25}
                step={1}
                className="field"
                value={draft.default_max_jobs}
                onChange={(event) =>
                  update({ default_max_jobs: event.target.value })
                }
              />
            </Field>
            <p className="mt-1 text-xs text-muted">
              1 to 25, for Prepare runs only, which use at most 20. Search only
              always uses 20, unless you type another number for that run.
            </p>
          </div>
          <div>
            <Field
              name="default_max_steps_per_job"
              text="Default max steps per job"
            >
              <input
                id="default_max_steps_per_job"
                name="default_max_steps_per_job"
                type="number"
                min={5}
                max={50}
                step={1}
                className="field"
                value={draft.default_max_steps_per_job}
                onChange={(event) =>
                  update({ default_max_steps_per_job: event.target.value })
                }
              />
            </Field>
            <p className="mt-1 text-xs text-muted">5 to 50</p>
          </div>
          <div>
            <Field name="action_delay_min_ms" text="Action delay min (ms)">
              <input
                id="action_delay_min_ms"
                name="action_delay_min_ms"
                type="number"
                min={1000}
                step={1}
                className="field"
                value={draft.action_delay_min_ms}
                onChange={(event) =>
                  update({ action_delay_min_ms: event.target.value })
                }
              />
            </Field>
            <p className="mt-1 text-xs text-muted">At least 1000 ms</p>
          </div>
          <div>
            <Field name="action_delay_max_ms" text="Action delay max (ms)">
              <input
                id="action_delay_max_ms"
                name="action_delay_max_ms"
                type="number"
                min={1000}
                step={1}
                className="field"
                value={draft.action_delay_max_ms}
                onChange={(event) =>
                  update({ action_delay_max_ms: event.target.value })
                }
              />
            </Field>
            <p className="mt-1 text-xs text-muted">
              Must be at least the minimum delay
            </p>
          </div>
        </div>

        <fieldset>
          <legend className="mb-1.5 font-medium">Theme</legend>
          <div className="grid max-w-xs grid-cols-2 gap-1 rounded-md border border-border-strong p-1">
            {(['dark', 'light'] as const).map((value) => (
              <label
                key={value}
                className="flex h-8 cursor-pointer items-center justify-center rounded text-muted has-checked:bg-accent has-checked:font-medium has-checked:text-accent-text has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
              >
                <input
                  type="radio"
                  name="theme"
                  value={value}
                  className="sr-only"
                  checked={draft.theme === value}
                  onChange={() => update({ theme: value })}
                />
                {value === 'dark' ? 'Dark' : 'Light'}
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">
            Current theme: {theme}. Dark is the default.
          </p>
        </fieldset>

        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            name="notifications_enabled"
            className="mt-1 size-4 accent-[var(--color-accent)]"
            checked={draft.notifications_enabled}
            onChange={(event) =>
              update({ notifications_enabled: event.target.checked })
            }
          />
          <span>
            <span className="block font-medium">Notifications</span>
            <span className="block text-xs text-muted">
              Show a desktop notification when a run waits for you or forms need
              review.
            </span>
          </span>
        </label>

        {problem && <Notice tone="danger">{problem}</Notice>}
        <div className="flex flex-wrap items-center gap-3">
          <button className="button button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
          <p role="status" className="text-muted empty:hidden">
            {message}
          </p>
        </div>
      </form>
    </section>
  );
}

function errorNotice(problem: string, loading: string) {
  if (problem) return <Notice tone="danger">{problem}</Notice>;
  return (
    <p role="status" className="card py-12 text-center text-muted">
      {loading}
    </p>
  );
}

const browserStates: Record<BrowserState, { tone: Tone; text: string }> = {
  open: { tone: 'success', text: 'Open' },
  closed: { tone: 'muted', text: 'Closed' },
  locked: { tone: 'warning', text: 'In use by another program' },
};

const claudeStates: Record<
  ClaudeStatus['status'],
  { tone: Tone; text: string }
> = {
  ok: { tone: 'success', text: 'Ready' },
  missing: { tone: 'danger', text: 'Not found' },
  failed: { tone: 'danger', text: 'Failed' },
};

const isolationStates: Record<
  ClaudeStatus['isolation'],
  { tone: Tone; text: string }
> = {
  isolated: { tone: 'success', text: 'Passed' },
  not_checked: { tone: 'warning', text: 'Not checked yet' },
  not_isolated: { tone: 'danger', text: 'Failed — runs are refused' },
};

type Tone = 'success' | 'warning' | 'danger' | 'muted';

const toneClass: Record<Tone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  muted: 'text-muted',
};

const toneIcon: Record<Tone, 'check' | 'warn' | 'cross' | 'dot'> = {
  success: 'check',
  warning: 'warn',
  danger: 'cross',
  muted: 'dot',
};

function Health() {
  const online = useOnline();
  const [status, setStatus] = useState<BrowserStatus>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(
    (signal?: AbortSignal) => {
      if (!online) return;
      api<BrowserStatus>('/browser/status', { signal }).then(
        (next) => {
          if (signal?.aborted) return;
          setStatus(next);
          setProblem('');
        },
        (cause: unknown) => {
          if (!signal?.aborted) setProblem(messageOf(cause));
        },
      );
    },
    [online],
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const launch = () => {
    setBusy(true);
    setProblem('');
    setMessage('');
    api('/browser/launch', { method: 'POST', json: { portal: 'kalibrr' } })
      .then(
        () => {
          setMessage('Chromium opened. Sign in to Kalibrr in the window.');
        },
        (cause: unknown) => setProblem(messageOf(cause)),
      )
      .finally(() => {
        setBusy(false);
        load();
      });
  };

  return (
    <section aria-labelledby="health-title" className="card p-4 sm:p-6">
      <h2 id="health-title" className="text-lg font-semibold">
        Browser and Claude
      </h2>
      <p className="mt-1 text-muted">
        Open Chromium once to sign in to Kalibrr. JobPilot never stores your
        password. Runs also need Claude Code CLI with isolation checks passing.
      </p>
      {!status && !problem && (
        <p role="status" className="mt-4 text-muted">
          Checking browser and Claude…
        </p>
      )}
      {problem && !status && (
        <div className="mt-4">
          <Notice tone="danger">{problem}</Notice>
        </div>
      )}
      {status && (
        <div className="mt-4 space-y-5">
          <ul className="space-y-3">
            <HealthLine
              name="Chromium"
              tone={status.chromium.installed ? 'success' : 'danger'}
              text={status.chromium.installed ? 'Installed' : 'Not installed'}
              detail={
                status.chromium.installed
                  ? undefined
                  : `Install it with: ${status.chromium.install_command}`
              }
            />
            <HealthLine
              name="Browser window"
              tone={browserStates[status.browser].tone}
              text={browserStates[status.browser].text}
            />
            <HealthLine
              name="Claude Code CLI"
              tone={claudeStates[status.claude.status].tone}
              text={
                status.claude.status === 'ok' && status.claude.version
                  ? `${claudeStates.ok.text} (${status.claude.version})`
                  : claudeStates[status.claude.status].text
              }
              detail={status.claude.message ?? undefined}
            />
            {status.claude.status === 'ok' && (
              <HealthLine
                name="Claude isolation"
                tone={isolationStates[status.claude.isolation].tone}
                text={isolationStates[status.claude.isolation].text}
              />
            )}
          </ul>
          {status.test_portal && (
            <p className="text-xs text-muted">
              Runs use the local test portal. The real Kalibrr site is not
              opened.
            </p>
          )}
          {problem && <Notice tone="danger">{problem}</Notice>}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="button"
              onClick={launch}
              disabled={busy}
            >
              <Icon name="external" />
              {busy ? 'Opening…' : 'Open Chromium for Kalibrr'}
            </button>
            <p role="status" className="text-muted empty:hidden">
              {message}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

function HealthLine({
  name,
  tone,
  text,
  detail,
}: {
  name: string;
  tone: Tone;
  text: string;
  detail?: string;
}) {
  return (
    <li className="flex items-start gap-2.5">
      <Icon name={toneIcon[tone]} className={`mt-0.5 ${toneClass[tone]}`} />
      <div className="min-w-0">
        <p className="wrap-anywhere">
          <span className="font-medium">{name}:</span> {text}
        </p>
        {detail && (
          <p className="mt-0.5 text-xs text-muted wrap-anywhere">{detail}</p>
        )}
      </div>
    </li>
  );
}
