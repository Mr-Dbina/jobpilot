import type {
  ApplicationPage,
  BrowserStatus,
  Run,
  Settings,
} from '@jobpilot/shared';
import { useEffect, useState, type MouseEvent } from 'react';
import { api, checkHealth, messageOf, useOnline } from './api.ts';
import { Applications } from './Applications.tsx';
import { Icon, Notice, type IconName } from './icon.tsx';
import { Jobs } from './Jobs.tsx';
import { Profile } from './Profile.tsx';
import { Review } from './Review.tsx';
import { RunConsole } from './RunConsole.tsx';
import { Settings as SettingsPage } from './Settings.tsx';
import { needsUser, useNotifications } from './use-notifications.ts';
import { useRun } from './use-run.ts';

const pages: { path: string; name: string; icon: IconName }[] = [
  { path: '/', name: 'Run console', icon: 'console' },
  { path: '/review', name: 'Review', icon: 'review' },
  { path: '/jobs', name: 'Real jobs', icon: 'search' },
  { path: '/applications', name: 'Applications', icon: 'table' },
  { path: '/profile', name: 'Profile', icon: 'person' },
  { path: '/settings', name: 'Settings', icon: 'settings' },
];

export function App() {
  const [location, setLocation] = useState(
    () => window.location.pathname + window.location.search,
  );
  const [status, setStatus] = useState<BrowserStatus>();
  const online = useOnline();
  const runState = useRun();
  const { run, setRun } = runState;
  const notifications = useNotifications(run);
  const [toReview, setToReview] = useState(0);
  const [problem, setProblem] = useState('');
  const [theme, setTheme] = useState<Settings['theme']>('dark');
  const waits = needsUser(run);
  const { pathname, searchParams } = new URL(location, window.location.origin);
  const page = pages.find(({ path }) => path === pathname);

  useEffect(() => {
    const onBack = () =>
      setLocation(window.location.pathname + window.location.search);
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);

  useEffect(() => {
    const name = page?.name ?? 'Page not found';
    document.title = `${waits ? '[ACTION] ' : ''}${name} · JobPilot PH`;
  }, [page, waits]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!online) return;
    api<Settings>('/settings').then(
      (saved) => setTheme(saved.theme),
      () => undefined,
    );
  }, [online]);

  useEffect(() => {
    if (!online) return;
    api<ApplicationPage>('/applications?status=needs_review&page_size=1').then(
      ({ total }) => setToReview(total),
      () => undefined,
    );
  }, [online, run?.jobs_found_count, pathname]);

  const resume = () => {
    setProblem('');
    api<Run>(`/runs/${run!.id}/control`, {
      method: 'POST',
      json: { action: 'resume' },
    }).then(setRun, (cause: unknown) => setProblem(messageOf(cause)));
  };

  useEffect(() => {
    if (online) {
      api<BrowserStatus>('/browser/status').then(setStatus, () => undefined);
      return;
    }
    const timer = setInterval(() => {
      checkHealth().catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [online]);

  /** Changes the page without a reload, so typed text and the feed stay. */
  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const { pathname: path, search } = event.currentTarget;
    window.history.pushState(null, '', path + search);
    setLocation(path + search);
    document.querySelector('main')?.focus();
  };

  return (
    <div className="min-h-dvh lg:pl-60">
      <a
        href="#main"
        className="button button-primary fixed top-2 left-2 z-20 -translate-y-20 focus:translate-y-0"
      >
        Skip to content
      </a>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-border bg-surface px-4 py-3 lg:fixed lg:inset-y-0 lg:left-0 lg:w-60 lg:flex-col lg:flex-nowrap lg:items-stretch lg:gap-6 lg:border-r lg:border-b-0 lg:py-6">
        <p className="text-base font-semibold lg:px-3">JobPilot PH</p>
        <nav
          aria-label="Main"
          className="-mx-2 flex flex-wrap gap-1 sm:mx-0 lg:flex-col"
        >
          {pages.map(({ path, name, icon }) => (
            <a
              key={path}
              href={path}
              onClick={go}
              aria-current={path === pathname ? 'page' : undefined}
              className="flex h-10 items-center gap-2 rounded-md px-2 text-muted sm:px-3 hover:bg-surface-2 hover:text-text aria-[current]:bg-surface-2 aria-[current]:font-medium aria-[current]:text-text"
            >
              <Icon name={icon} className="hidden sm:block" />
              {name}
              {path === '/review' && toReview > 0 && (
                <span className="rounded-full bg-accent px-1.5 text-xs font-medium text-accent-text tabular-nums">
                  {toReview}
                  <span className="sr-only"> waiting</span>
                </span>
              )}
            </a>
          ))}
        </nav>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 outline-none lg:px-8 lg:py-8"
      >
        {status?.test_portal && pathname !== '/jobs' && (
          <p className="card flex items-start gap-3 px-4 py-3">
            <Icon name="warn" className="mt-0.5 text-warning" />
            <span>
              <strong className="font-semibold">Demo data.</strong> Openings
              come from a test portal on this computer. The jobs and companies
              are made up.
            </span>
          </p>
        )}
        {!online && (
          <Notice tone="danger">
            <strong className="font-semibold">Disconnected.</strong> The
            JobPilot API is not answering. Trying again every 2 seconds. Text
            you typed is kept.
          </Notice>
        )}
        {waits && pathname !== '/' && (
          <Notice tone="warning">
            <strong className="font-semibold">The run waits for you.</strong>{' '}
            {problem || run.pause_reason}{' '}
            <a href="/" onClick={go} className="link">
              Open the run console
            </a>
            {' or '}
            <button type="button" className="link" onClick={resume}>
              resume
            </button>
            .
          </Notice>
        )}
        {/* Stays in the page, so a typed goal survives a visit elsewhere. */}
        <div hidden={pathname !== '/'}>
          <RunConsole
            shown={pathname === '/'}
            state={runState}
            status={status}
            notifications={notifications}
            go={go}
          />
        </div>
        {pathname === '/review' && (
          <Review run={run} go={go} onCount={setToReview} />
        )}
        {pathname === '/jobs' && <Jobs />}
        {pathname === '/applications' && (
          <Applications runId={searchParams.get('run_id')} run={run} go={go} />
        )}
        {pathname === '/profile' && <Profile />}
        {pathname === '/settings' && (
          <SettingsPage theme={theme} onThemeChange={setTheme} />
        )}
        {!page && (
          <div>
            <h1 className="text-2xl font-semibold">Page not found</h1>
            <p className="mt-2 text-muted">
              Go to the{' '}
              <a href="/" onClick={go} className="link text-text">
                run console
              </a>
              .
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
