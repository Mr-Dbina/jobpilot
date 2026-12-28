import type { Run, RunStep } from '@jobpilot/shared';
import { ApiError, apiFetch } from './api.ts';

export type RunMessage =
  | { event: 'step'; data: RunStep }
  | { event: 'run_status' | 'action_needed' | 'done'; data: Run }
  | { event: 'heartbeat'; data: object };

/** Splits a server-sent event stream into messages, however it is chunked. */
export async function* readMessages(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    text += decoder.decode(value, { stream: true });
    const blocks = text.split('\n\n');
    text = blocks.pop() ?? '';
    for (const block of blocks) {
      const fields = Object.fromEntries(
        block.split('\n').map((line) => {
          const colon = line.indexOf(': ');
          return [line.slice(0, colon), line.slice(colon + 2)];
        }),
      ) as Record<string, string>;
      yield {
        event: fields.event,
        data: JSON.parse(fields.data) as unknown,
      } as RunMessage;
    }
  }
}

/** Follows a run to its end. After a drop, it asks only for missed steps. */
export async function followRun(
  id: string,
  signal: AbortSignal,
  onMessage: (message: RunMessage) => void,
  onConnected: (connected: boolean) => void,
  retryMs = 2000,
) {
  let lastStep = 0;
  while (!signal.aborted) {
    try {
      const response = await apiFetch(`/runs/${id}/events`, {
        signal,
        headers: { 'last-event-id': String(lastStep) },
      });
      if (!response.ok || !response.body) {
        const { error } = (await response.json()) as { error: ApiError };
        throw new ApiError(error.code, error.message);
      }
      onConnected(true);
      for await (const message of readMessages(response.body)) {
        if (signal.aborted) return;
        if (message.event === 'step') lastStep = message.data.id;
        onMessage(message);
        if (message.event === 'done') return;
      }
    } catch (error) {
      if (signal.aborted) return;
      // The run is gone, so asking again cannot help.
      if (error instanceof ApiError && error.code === 'NOT_FOUND') throw error;
    }
    onConnected(false);
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}
