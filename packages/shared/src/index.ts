import { z } from 'zod';

export type ApiResponse<T> =
  | { success: true; data: T; error: null }
  | { success: false; data: null; error: { code: string; message: string } };

export type Health = { status: 'ok' };

export const settingsSchema = z
  .strictObject({
    default_max_jobs: z.int().min(1).max(25),
    default_max_steps_per_job: z.int().min(5).max(50),
    action_delay_min_ms: z.int().min(1000),
    action_delay_max_ms: z.int(),
    theme: z.enum(['dark', 'light']),
    notifications_enabled: z.boolean(),
  })
  .refine((value) => value.action_delay_max_ms >= value.action_delay_min_ms, {
    path: ['action_delay_max_ms'],
    message: 'must not be less than action_delay_min_ms',
  });
export type Settings = z.infer<typeof settingsSchema>;

export const profileSchema = z.strictObject({
  full_name: z.string().trim().max(200),
  email: z.union([z.literal(''), z.email()]),
  phone: z.string().trim().max(50),
  location: z.string().trim().max(200),
  summary: z.string().trim().max(5000),
  skills: z.array(z.string().trim().min(1).max(80)).max(100),
  links: z.array(z.url({ protocol: /^https?$/ }).max(2000)).max(20),
  target_hours: z.int().min(1).nullable(),
  preferred_setup: z.string().trim().max(200),
  /** Typed or pasted by the user. An upload never fills or clears it. */
  cv_text: z.string().max(100_000),
});
export type Profile = z.infer<typeof profileSchema> & {
  cv_file_name: string | null;
  updated_at: string;
};

export const snippetSchema = z.strictObject({
  question_pattern: z.string().trim().min(1).max(1000),
  answer_text: z.string().trim().min(1).max(5000),
});
export type Snippet = z.infer<typeof snippetSchema> & {
  id: number;
  updated_at: string;
};

/** Terms findings behind these values: docs/BLUEPRINT.md, TRD 3.3. */
export const PORTAL_POLICY = {
  kalibrr: {
    name: 'Kalibrr',
    automation: 'enabled',
    login_url: 'https://www.kalibrr.com/login',
  },
  indeed_ph: { name: 'Indeed PH', automation: 'held' },
  jobstreet: { name: 'JobStreet', automation: 'held' },
  linkedin: { name: 'LinkedIn', automation: 'manual_only' },
} as const;

const portalSchema = z.enum(['kalibrr', 'indeed_ph', 'jobstreet', 'linkedin']);

export const launchSchema = z.strictObject({ portal: portalSchema });

export const startRunSchema = z.strictObject({
  goal_prompt: z.string().trim().min(1).max(1000),
  mode: z.literal('search_only', 'only search_only is available'),
  portals: z.array(portalSchema).min(1).max(4),
  max_jobs: z.int().min(1).max(20).default(20),
  /** Defaults to the saved setting. */
  max_steps_per_job: z.int().min(5).max(50).optional(),
});
export type StartRun = z.infer<typeof startRunSchema>;

export const controlRunSchema = z.strictObject({
  action: z.enum(['pause', 'resume', 'stop']),
});

const reason = z.string().max(200);
/** Playwright adds the f part after the first page load. */
const ref = z.string().regex(/^(f[0-9]{1,5})?e[0-9]{1,5}$/);
const field = z.string().max(1000);

/**
 * The only actions Claude can ask for (TRD 3.2). Form actions are left out, so
 * a search_only run rejects them as unknown.
 */
export const agentStepSchema = z.strictObject({
  step: z.discriminatedUnion('action', [
    z.strictObject({
      action: z.literal('search'),
      query: z.string().max(120),
      location: z.string().max(80),
      reason,
    }),
    z.strictObject({ action: z.enum(['navigate', 'click']), ref, reason }),
    z.strictObject({
      action: z.literal('extract_job'),
      company: field,
      job_title: field,
      location: field,
      work_setup: field,
      salary: field,
      deadline_text: field,
      eligibility: field,
      required_skills: z.array(z.string().max(80)).max(30),
      reason,
    }),
    z.strictObject({
      action: z.enum(['skip_job', 'ask_user', 'finish']),
      reason,
    }),
  ]),
});
export type AgentStep = z.infer<typeof agentStepSchema>['step'];

const trackingParam =
  /^(utm_.*|gclid|fbclid|msclkid|mc_cid|mc_eid|ref|referrer|source|src|trk)$/i;

/** Two links to the same opening give the same text (FAIL-6). */
export function normalizeJobUrl(link: string) {
  const url = new URL(link);
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (trackingParam.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.href;
}

/** locked: another program is using the browser profile. */
export type BrowserState = 'open' | 'closed' | 'locked';

export type ClaudeStatus = {
  status: 'ok' | 'missing' | 'failed';
  version: string | null;
  message: string | null;
  /** Result of the self-check (TRD 3.1). Runs are refused unless isolated. */
  isolation: 'not_checked' | 'isolated' | 'not_isolated';
};

export type BrowserStatus = {
  browser: BrowserState;
  chromium: { installed: boolean; install_command: string };
  claude: ClaudeStatus;
};
