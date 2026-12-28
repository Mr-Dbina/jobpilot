import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { loadEnv } from './env.ts';

const valid = {
  API_PORT: '3001',
  API_HOST: '127.0.0.1',
  WEB_ORIGIN: 'http://127.0.0.1:5173',
  DATA_DIR: 'data',
  BROWSER_PROFILE_DIR: 'browser-profile',
  CLAUDE_CLI_BIN: 'claude',
  LOG_LEVEL: 'info',
};

describe('loadEnv', () => {
  test('parses a valid environment and resolves folders from the repo root', () => {
    const root = path.resolve(import.meta.dirname, '../../../..');
    expect(loadEnv(valid)).toEqual({
      ...valid,
      CLAUDE_MODEL: 'sonnet',
      API_PORT: 3001,
      DATA_DIR: path.join(root, 'data'),
      BROWSER_PROFILE_DIR: path.join(root, 'browser-profile'),
    });
  });

  test.each(['0.0.0.0', 'localhost', '::1', '192.168.1.5', ''])(
    'rejects API_HOST=%j',
    (API_HOST) => {
      expect(() => loadEnv({ ...valid, API_HOST })).toThrow(
        'API_HOST: must be 127.0.0.1',
      );
    },
  );

  test.each(['', '0', '65536', '30.5', 'abc'])(
    'rejects API_PORT=%j',
    (API_PORT) => {
      expect(() => loadEnv({ ...valid, API_PORT })).toThrow('API_PORT:');
    },
  );

  test.each(['https://example.com', 'http://127.0.0.1:5173/', ''])(
    'rejects WEB_ORIGIN=%j',
    (WEB_ORIGIN) => {
      expect(() => loadEnv({ ...valid, WEB_ORIGIN })).toThrow('WEB_ORIGIN:');
    },
  );

  test('TEST_PORTAL_ORIGIN may be empty, and must be on this computer', () => {
    const load = (TEST_PORTAL_ORIGIN: string) =>
      loadEnv({ ...valid, TEST_PORTAL_ORIGIN }).TEST_PORTAL_ORIGIN;
    expect(load('')).toBeUndefined();
    expect(load('http://127.0.0.1:4100')).toBe('http://127.0.0.1:4100');
    expect(() => load('https://www.kalibrr.com')).toThrow('TEST_PORTAL_ORIGIN');
  });

  test('names every missing variable', () => {
    for (const name of Object.keys(valid)) {
      expect(() => loadEnv({})).toThrow(`${name}:`);
    }
  });
});
