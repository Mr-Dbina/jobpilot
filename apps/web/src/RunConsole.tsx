import type {
  BrowserStatus,
  Run,
  RunStep,
  Settings,
  StartRun,
} from '@jobpilot/shared';
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type SubmitEvent,
} from 'react';
import { api, messageOf, useOnline } from './api.ts';
import { formatDuration, label, safeUrl } from './format.ts';
import { Icon, Notice, StatusPill, type IconName } from './icon.tsx';
import { isActive, type RunState } from './use-run.ts';

const presets = [
  'Find 5 software internships',
  'Find remote web developer internships',
  'Find AI and data internships',
  'Find QA and testing internships',
  'Find mobile and backend internships',
];

type Props = {
  state: RunState;
  status: BrowserStatus | undefined;
  go: (event: MouseEvent<HTMLAnchorElement>) => void;
};

export function RunConsole({ state, status, go }: Props) {
  const { run, setRun, steps, connected, error, loadLatest } = state;
  const online = useOnline();
  const [goal, setGoal] = useState('');
  const [maxJobs, setMaxJobs] = useState('20');
  const [maxSteps, setMaxSteps] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const active = isActive(run);

  useEffect(() => {
    if (!online) return;
    api<Settings>('/settings').then(
      (settings) =>
        setMaxSteps(
          (typed) => typed || String(settings.default_max_steps_per_job),
        ),
      () => undefined,
    );
  }, [online]);

  async function send(name: string, work: () => Promise<Run>) {
    setBusy(name);
    setProblem('');
    try {
      setRun(await work());
    } catch (cause) {
      setProblem(messageOf(cause));
      // Another tab may have started a run or ended this one.
      await loadLatest();
    } finally {
      setBusy('');
    }
  }

  const start = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const json: StartRun = {
      goal_prompt: goal,
      mode: 'search_only',
      portals: ['kalibrr'],
      max_jobs: Number(maxJobs),
      ...(maxSteps && { max_steps_per_job: Number(maxSteps) }),
    };
    void send('start', () => api<Run>('/runs', { method: 'POST', json }));
  };
  const control = (action: 'pause' | 'resume' | 'stop') =>
    void send(action, () =>
      api<Run>(`/runs/${run!.id}/control`, {
        method: 'POST',
        json: { action },
      }),
    );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Run console</h1>
        <p className="mt-1 text-muted">
          The agent searches in a Chromium window and saves openings with links.
          It never fills in or submits a form.
        </p>
      </div>

      {status && status.claude.status !== 'ok' && (
        <Notice tone="warning">
          Claude Code is not ready, so runs cannot start.{' '}
          {status.claude.message}
        </Notice>
      )}

      <Kpis run={run} steps={steps} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <form onSubmit={start} className="card space-y-5 p-4 sm:p-5">
          <div>
            <label htmlFor="goal" className="mb-1.5 block font-medium">
              Goal
            </label>
            <textarea
              id="goal"
              className="field"
              rows={3}
              required
              maxLength={1000}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="Find 5 software internships"
            />
          </div>
          <div
            role="group"
            aria-label="Preset goals"
            className="flex flex-wrap gap-2"
          >
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setGoal(preset)}
                className="min-h-8 rounded-full border border-border-strong px-3 py-1 text-left text-xs hover:bg-surface-2"
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="max-jobs" className="mb-1.5 block font-medium">
                Max openings
              </label>
              <input
                id="max-jobs"
                className="field"
                type="number"
                required
                min={1}
                max={20}
                value={maxJobs}
                onChange={(event) => setMaxJobs(event.target.value)}
              />
              <p className="mt-1 text-xs text-muted">1 to 20</p>
            </div>
            <div>
              <label htmlFor="max-steps" className="mb-1.5 block font-medium">
                Steps per opening
              </label>
              <input
                id="max-steps"
                className="field"
                type="number"
                min={5}
                max={50}
                value={maxSteps}
                onChange={(event) => setMaxSteps(event.target.value)}
              />
              <p className="mt-1 text-xs text-muted">5 to 50</p>
            </div>
          </div>
          <button
            className="button button-primary w-full"
            disabled={busy !== ''}
          >
            {busy === 'start' ? 'Starting…' : 'Start run'}
          </button>
          {problem && <Notice tone="danger">{problem}</Notice>}
        </form>

        <section aria-labelledby="feed-title" className="card">
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
            <h2 id="feed-title" className="text-base font-semibold">
              Live feed
            </h2>
            {run && (
              <StatusPill status={run.status}>{label(run.status)}</StatusPill>
            )}
            {active && !connected && (
              <span role="status" className="text-xs text-muted">
                Reconnecting…
              </span>
            )}
            {active && (
              <div className="ml-auto flex gap-2">
                {run?.status === 'running' ? (
                  <button
                    type="button"
                    className="button"
                    disabled={busy !== ''}
                    onClick={() => control('pause')}
                  >
                    Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button"
                    disabled={busy !== ''}
                    onClick={() => control('resume')}
                  >
                    Resume
                  </button>
                )}
                <button
                  type="button"
                  className="button"
                  disabled={busy !== ''}
                  onClick={() => control('stop')}
                >
                  {busy === 'stop' ? 'Stopping…' : 'Stop'}
                </button>
              </div>
            )}
          </div>
          <div className="space-y-4 p-4 sm:p-5">
            {run && (
              <p className="wrap-anywhere">
                <span className="text-muted">Goal: </span>
                {run.goal_prompt}
              </p>
            )}
            {active && run?.pause_reason && (
              <Notice tone="warning">
                {run.pause_reason} Check the Chromium window, then select
                Resume.
              </Notice>
            )}
            {run === undefined && !error && (
              <p role="status" className="py-8 text-center text-muted">
                Loading the last run…
              </p>
            )}
            {run === undefined && error && (
              <Notice tone="danger">
                {error}{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => void loadLatest()}
                >
                  Try again
                </button>
              </Notice>
            )}
            {run === null && (
              <p className="py-8 text-center text-muted">
                No runs yet. Pick a preset or type a goal, then start.
              </p>
            )}
            {run && <Feed steps={steps} />}
            {run && run.jobs_found_count > 0 && (
              <a
                href={`/applications?run_id=${run.id}`}
                onClick={go}
                className="link inline-block"
              >
                See the openings from this run
              </a>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function Kpis({ run, steps }: { run: RunState['run']; steps: RunStep[] }) {
  const [now, setNow] = useState(() => Date.now());
  const active = isActive(run);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  const end = run?.ended_at ? Date.parse(run.ended_at) : now;
  const values = run && [
    ['Saved', `${run.jobs_found_count} of ${run.max_jobs}`],
    ['Skipped', run.jobs_skipped_count],
    ['Steps', steps.length],
    ['Time', formatDuration(end - Date.parse(run.started_at))],
  ];
  return (
    <section aria-label={active ? 'Current run' : 'Last run'}>
      <dl className="card grid grid-cols-2 gap-px overflow-hidden bg-border sm:grid-cols-4">
        {(
          values ?? ['Saved', 'Skipped', 'Steps', 'Time'].map((n) => [n, '–'])
        ).map(([name, value]) => (
          <div key={name} className="bg-surface px-4 py-3 sm:px-5">
            <dt className="text-xs text-muted">{name}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const stepIcons: Record<RunStep['status'], [IconName, string]> = {
  ok: ['check', 'text-success'],
  warn: ['warn', 'text-warning'],
  error: ['cross', 'text-danger'],
};

function Feed({ steps }: { steps: RunStep[] }) {
  const list = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);
  // Follows new steps, unless the user scrolled up to read older ones.
  useEffect(() => {
    if (atEnd.current) list.current?.scrollTo(0, list.current.scrollHeight);
  }, [steps]);

  return (
    <div role="log" aria-label="Run steps">
      <ol
        ref={list}
        tabIndex={0}
        onScroll={({ currentTarget: box }) => {
          atEnd.current =
            box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        }}
        className="relative max-h-[28rem] overflow-y-auto font-mono text-mono"
      >
        {steps.map((step) => {
          const [icon, color] = stepIcons[step.status];
          const link =
            step.action_type === 'extract_job' && step.application_id
              ? safeUrl(step.target_url)
              : undefined;
          return (
            <li
              key={step.id}
              className="flex gap-3 border-b border-border py-2 last:border-0"
            >
              <Icon name={icon} className={`mt-0.5 ${color}`} />
              <div className="min-w-0 flex-1">
                <p className="text-muted">
                  {label(step.action_type)}
                  {step.status !== 'ok' && ` (${step.status})`}
                  {' · '}
                  <time dateTime={step.created_at}>
                    {new Date(step.created_at).toLocaleTimeString('en-PH')}
                  </time>
                </p>
                <p className="wrap-anywhere">
                  {step.detail_text}{' '}
                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="link whitespace-nowrap"
                    >
                      Open listing
                      <span className="sr-only"> (new tab)</span>
                    </a>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
