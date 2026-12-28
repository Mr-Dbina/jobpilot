import path from 'node:path';
import { z } from 'zod';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const required = z.string('is required').trim().min(1, 'is required');
const folder = required.transform((value) => path.resolve(repoRoot, value));

const envSchema = z.object({
  API_PORT: required
    .regex(/^\d+$/, 'must be a whole number')
    .transform(Number)
    .pipe(
      z.number().min(1, 'must be 1 to 65535').max(65535, 'must be 1 to 65535'),
    ),
  API_HOST: z.literal('127.0.0.1', 'must be 127.0.0.1 (local-only app)'),
  WEB_ORIGIN: required.regex(
    /^http:\/\/127\.0\.0\.1:\d+$/,
    'must look like http://127.0.0.1:5173',
  ),
  DATA_DIR: folder,
  BROWSER_PROFILE_DIR: folder,
  CLAUDE_CLI_BIN: required,
  CLAUDE_MODEL: z.string().trim().min(1).default('sonnet'),
  TEST_PORTAL_ORIGIN: z
    .union([
      z.literal('').transform(() => undefined),
      z
        .string()
        .regex(
          /^http:\/\/127\.0\.0\.1:\d+$/,
          'must look like http://127.0.0.1:4100',
        ),
    ])
    .optional(),
  LOG_LEVEL: z.enum(
    ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
    'must be fatal, error, warn, info, debug, trace or silent',
  ),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
  );
  throw new Error(
    `Invalid environment. Compare .env with .env.example:\n${problems.join('\n')}`,
  );
}
