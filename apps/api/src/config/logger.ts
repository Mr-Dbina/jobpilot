import type { Env } from './env.ts';

const privateKeys = ['cookie', 'x-local-token', 'email', 'phone'];

export function loggerOptions(level: Env['LOG_LEVEL']) {
  return {
    level,
    // shortcut: covers three levels of nesting, add a level if deeper objects are logged
    redact: privateKeys.flatMap((key) => [
      `["${key}"]`,
      `*["${key}"]`,
      `*.*["${key}"]`,
    ]),
  };
}
