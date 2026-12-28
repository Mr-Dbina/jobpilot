import type { Run, Settings } from '@jobpilot/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from './api.ts';
import { isActive } from './use-run.ts';

const isSupported = 'Notification' in window;

/** True while the run cannot go on without the user. */
export const needsUser = (run: Run | null | undefined): run is Run =>
  run != null && isActive(run) && run.pause_reason !== null;

/**
 * Tells the user when a run waits for them, or when it ends with forms to
 * review. Only for changes seen live, so a reload repeats nothing.
 */
export function useNotifications(run: Run | null | undefined) {
  const [permission, setPermission] = useState(
    isSupported ? Notification.permission : 'denied',
  );
  const [enabled, setEnabled] = useState(false);
  const last = useRef<Run>(undefined);

  useEffect(() => {
    api<Settings>('/settings').then(
      (settings) => setEnabled(settings.notifications_enabled),
      () => undefined,
    );
  }, []);

  useEffect(() => {
    const before = last.current;
    last.current = run ?? undefined;
    if (!run || before?.id !== run.id) return;
    let text;
    if (needsUser(run) && !needsUser(before)) {
      text = `The run waits for you. ${run.pause_reason}`;
    } else if (
      isActive(before) &&
      !isActive(run) &&
      run.mode === 'prepare' &&
      run.jobs_found_count > 0
    ) {
      text = `${run.jobs_found_count} filled ${run.jobs_found_count === 1 ? 'form is' : 'forms are'} ready for your review.`;
    }
    if (!text || !enabled || permission !== 'granted') return;
    const notification = new Notification('JobPilot PH', {
      body: text,
      tag: run.id,
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  }, [run, enabled, permission]);

  return {
    /** Browsers only ask after a click. */
    canAsk: enabled && permission === 'default',
    isBlocked: enabled && permission === 'denied',
    ask: () => void Notification.requestPermission().then(setPermission),
  };
}
