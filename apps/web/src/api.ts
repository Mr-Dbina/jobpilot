import type { ApiResponse } from '@jobpilot/shared';
import { useSyncExternalStore } from 'react';

/** The API answered with an error. */
export class ApiError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

let online = true;
const listeners = new Set<() => void>();
function setOnline(value: boolean) {
  if (online === value) return;
  online = value;
  for (const listener of listeners) listener();
}

/** False from the first unanswered call until the next answered one. */
export const useOnline = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => online,
  );

// Kept in memory only (ADR-6).
let token: Promise<string> | undefined;

async function request(path: string, init: RequestInit = {}) {
  let response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (!init.signal?.aborted) setOnline(false);
    throw error;
  }
  const type = response.headers.get('content-type') ?? '';
  // The Vite proxy answers in plain text while the API is down.
  const answered = /json|event-stream|image|pdf|csv/.test(type);
  setOnline(answered);
  if (!answered) throw new Error('The API is not answering.');
  return response;
}

export async function read<T>(response: Response) {
  const body = (await response.json()) as ApiResponse<T>;
  if (!body.success) throw new ApiError(body.error.code, body.error.message);
  return body.data;
}

/** Adds the token, and gets a new one once if the API restarted. */
export async function apiFetch(path: string, init: RequestInit = {}) {
  const send = async () => {
    token ??= request('/boot').then((response) =>
      read<{ token: string }>(response).then((data) => data.token),
    );
    const pending = token;
    const headers = new Headers(init.headers);
    try {
      headers.set('x-local-token', await pending);
    } catch (error) {
      if (token === pending) token = undefined;
      throw error;
    }
    const response = await request(`/api/v1${path}`, { ...init, headers });
    if (response.status === 401 && token === pending) token = undefined;
    return response;
  };
  const response = await send();
  return response.status === 401 ? send() : response;
}

export async function api<T>(
  path: string,
  { json, ...init }: RequestInit & { json?: unknown } = {},
) {
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers = { 'content-type': 'application/json' };
  }
  return read<T>(await apiFetch(path, init));
}

export const checkHealth = () => request('/health');

export const messageOf = (error: unknown) =>
  error instanceof ApiError
    ? error.message
    : 'The API did not answer. Nothing was changed. Try again when it is back.';
