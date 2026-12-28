import type { Run, RunStep } from '@jobpilot/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, messageOf, useOnline } from './api.ts';
import { followRun } from './run-events.ts';

export const isActive = (run: Run | null | undefined) =>
  run != null && run.ended_at === null;

/** The newest run, followed live. undefined: loading. null: no run yet. */
export function useRun() {
  const [run, setRun] = useState<Run | null>();
  const [steps, setSteps] = useState<RunStep[]>([]);
  const [connected, setConnected] = useState(true);
  const [error, setError] = useState('');
  const online = useOnline();
  const id = run?.id;

  const loadLatest = useCallback(async () => {
    try {
      const [latest = null] = await api<Run[]>('/runs');
      setRun(latest);
      setError('');
    } catch (cause) {
      setError(messageOf(cause));
    }
  }, []);

  useEffect(() => {
    if (online && !id) void loadLatest();
  }, [online, id, loadLatest]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setSteps([]);
    followRun(
      id,
      controller.signal,
      (message) => {
        if (message.event === 'step') {
          setSteps((current) => [...current, message.data]);
        } else if (message.event !== 'heartbeat') {
          setRun(message.data);
        }
      },
      setConnected,
    ).catch(() => setRun(undefined));
    return () => controller.abort();
  }, [id]);

  return { run, setRun, steps, connected, error, loadLatest };
}
export type RunState = ReturnType<typeof useRun>;
