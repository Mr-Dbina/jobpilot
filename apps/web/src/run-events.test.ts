import { expect, test } from 'vitest';
import { readMessages, type RunMessage } from './run-events.ts';

test('reads messages that arrive in pieces, even inside a character', async () => {
  const bytes = new TextEncoder().encode(
    'id: 7\nevent: step\ndata: {"id":7,"detail_text":"Señor: dev"}\n\nevent: heartbeat\ndata: {}\n\nevent: cut',
  );
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const messages: RunMessage[] = [];
  for await (const message of readMessages(body)) messages.push(message);
  expect(messages).toEqual([
    { event: 'step', data: { id: 7, detail_text: 'Señor: dev' } },
    { event: 'heartbeat', data: {} },
  ]);
});
