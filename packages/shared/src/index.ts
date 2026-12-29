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
  greenhouse: { name: 'Greenhouse', automation: 'manual_only' },
  lever: { name: 'Lever', automation: 'manual_only' },
  ashby: { name: 'Ashby', automation: 'manual_only' },
} as const;

/** Public job feeds that JobPilot reads. It never opens their forms. */
export const jobSources = ['greenhouse', 'lever', 'ashby'] as const;
export type JobSource = (typeof jobSources)[number];

const portalSchema = z.enum([
  'kalibrr',
  'indeed_ph',
  'jobstreet',
  'linkedin',
  ...jobSources,
]);
export type Portal = z.infer<typeof portalSchema>;

export const launchSchema = z.strictObject({ portal: portalSchema });

export const startRunSchema = z.strictObject({
  goal_prompt: z.string().trim().min(1).max(1000),
  mode: z.enum(['search_only', 'prepare']),
  portals: z.array(portalSchema).min(1).max(4),
  /** Defaults to 20 openings, or to the saved setting for applications. */
  max_jobs: z.int().min(1).max(20).optional(),
  /** Defaults to the saved setting. */
  max_steps_per_job: z.int().min(5).max(50).optional(),
});
export type StartRun = z.infer<typeof startRunSchema>;

export const controlRunSchema = z.strictObject({
  action: z.enum(['pause', 'resume', 'stop']),
});

/** What the API sends for a run. */
export type Run = {
  id: string;
  goal_prompt: string;
  portals: string[];
  mode: 'search_only' | 'prepare';
  status:
    | 'running'
    | 'waiting_for_user'
    | 'paused'
    | 'completed'
    | 'aborted'
    | 'failed';
  max_jobs: number;
  max_steps_per_job: number;
  jobs_found_count: number;
  jobs_skipped_count: number;
  pause_reason: string | null;
  started_at: string;
  ended_at: string | null;
};

export type RunStep = {
  id: number;
  step_number: number;
  application_id: string | null;
  action_type: string;
  target_url: string | null;
  detail_text: string;
  status: 'ok' | 'warn' | 'error';
  created_at: string;
};

export const applicationStatuses = [
  'found',
  'preparing',
  'draft',
  'needs_review',
  'applied',
  'interview',
  'offer',
  'rejected',
  'skipped',
  'failed',
] as const;
export type ApplicationStatus = (typeof applicationStatuses)[number];

/** The other statuses belong to the agent. */
export const userStatuses = [
  'found',
  'preparing',
  'applied',
  'interview',
  'offer',
  'rejected',
  'skipped',
] as const satisfies readonly ApplicationStatus[];

export const httpUrl = z.url({ protocol: /^https?$/ }).max(2000);
export const maxDescription = 20_000;
const shortText = z.string().trim().max(1000);

const applicationFields = z.strictObject({
  company: shortText.min(1),
  job_title: shortText.min(1),
  location: shortText,
  work_setup: shortText,
  salary: shortText,
  eligibility: shortText,
  deadline: z.iso.date().nullable(),
  required_skills: z.array(z.string().trim().min(1).max(80)).max(30),
  status: z.enum(userStatuses),
  interview_at: z.iso.datetime().nullable(),
  interview_link: httpUrl.nullable(),
  notes: z.string().trim().max(5000),
  follow_up_on: z.iso.date().nullable(),
  job_description: z.string().trim().max(maxDescription),
});

export const updateApplicationSchema = applicationFields
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'nothing to change');

export const createApplicationSchema = applicationFields
  .partial()
  .required({ company: true, job_title: true })
  .extend({ portal: portalSchema, external_url: httpUrl });

export const applicationSorts = [
  'updated_at',
  'deadline',
  'company',
  'job_title',
] as const;

export const applicationQuerySchema = z.strictObject({
  q: z.string().trim().max(200).default(''),
  status: z.enum(applicationStatuses).optional(),
  portal: portalSchema.optional(),
  run_id: z.uuid().optional(),
  sort: z.enum(applicationSorts).default('updated_at'),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});

export type Application = {
  id: string;
  run_id: string | null;
  portal: Portal;
  external_url: string;
  company: string;
  job_title: string;
  location: string;
  work_setup: string;
  salary: string;
  eligibility: string;
  deadline: string | null;
  required_skills: string[];
  status: ApplicationStatus;
  is_manual: boolean;
  interview_at: string | null;
  interview_link: string | null;
  notes: string;
  applied_at: string | null;
  follow_up_on: string | null;
  job_description: string;
  kit: JobKit | null;
  filled_fields: FilledField[];
  /** "POST https://…", where the approved form is sent. */
  form_target: string | null;
  /** Why the last try to fill in or send the form failed. */
  review_error: string | null;
  has_screenshot: boolean;
  created_at: string;
  updated_at: string;
};

export type FieldKind = 'text' | 'choice' | 'check' | 'file' | 'password';

/** Why a field needs the user. */
export type FieldFlag =
  'no_answer' | 'does_not_fit' | 'changed_by_page' | 'upload_blocked';

/** One field of a filled application form, as the user reviews it. */
export type FilledField = {
  index: number;
  label: string;
  kind: FieldKind;
  value: string;
  required: boolean;
  /** Where the answer came from. null: empty, or already on the page. */
  source: {
    kind: 'profile' | 'qa' | 'cv' | 'browser';
    key: string;
    label: string;
  } | null;
  flag: FieldFlag | null;
};

export const decisionSchema = z.strictObject({
  /** refill: opens a lost form again and fills in the same answers. */
  action: z.enum(['approve_submit', 'skip', 'focus_browser', 'refill']),
});
export type Decision = z.infer<typeof decisionSchema>['action'];

/**
 * The only answer Claude can give about a saved job: how it fits, and texts
 * for the user to check and copy. Nothing here is ever sent by JobPilot.
 */
export const jobKitSchema = z.strictObject({
  required_skills: z.array(z.string().trim().min(1).max(80)).max(30),
  fit_score: z.int().min(0).max(100),
  fit_reason: z.string().trim().max(400),
  /** Requirements that the profile does not meet. */
  mismatches: z.array(z.string().trim().min(1).max(300)).max(10),
  missing_skills: z.array(z.string().trim().min(1).max(80)).max(30),
  cover_note: z.string().trim().min(1).max(3000),
  answers: z
    .array(
      z.strictObject({
        question: z.string().trim().min(1).max(300),
        answer: z.string().trim().min(1).max(1500),
      }),
    )
    .max(6),
});
export type JobKit = z.infer<typeof jobKitSchema>;

export const maxWatched = 30;
export const watchSchema = z.strictObject({
  source: z.enum(jobSources),
  slug: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9][a-z0-9._-]{0,99}$/i,
      'use the company name from the job board address, such as gitlab',
    ),
});
export type WatchedCompany = z.infer<typeof watchSchema> & {
  id: number;
  last_synced_at: string | null;
  last_error: string | null;
  job_count: number;
};

export const jobLevels = ['intern', 'ojt', 'junior'] as const;
export const jobTopics = [
  'full-stack',
  'software',
  'ai',
  'react',
  'typescript',
  'node',
] as const;
export const jobPlaces = [
  'philippines',
  'remote',
  'apac',
  'worldwide',
] as const;
export type JobPlace = (typeof jobPlaces)[number];

/** "a,b" in the address to ['a', 'b'] */
const listOf = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .default('')
    .transform((text) => text.split(',').filter(Boolean))
    .pipe(z.array(z.enum(values)));

export const jobQuerySchema = z.strictObject({
  keywords: listOf([...jobLevels, ...jobTopics]),
  places: listOf(jobPlaces),
  min_score: z.coerce.number().int().min(0).max(100).default(0),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});
export type JobQuery = z.infer<typeof jobQuerySchema>;

export type DiscoveredJob = {
  id: number;
  source: JobSource;
  company: string;
  title: string;
  location: string;
  is_remote: boolean;
  url: string;
  description: string;
  posted_at: string | null;
  /** Counted by JobPilot, without Claude. */
  score: number;
  matched_skills: string[];
  /** The tracker already has this link. */
  is_saved: boolean;
};
/** total: after the filters. stored: before them. */
export type JobPage = { items: DiscoveredJob[]; total: number; stored: number };

export type SyncResult = {
  added: number;
  updated: number;
  removed: number;
  failed: number;
};

export type ApplicationPage = { items: Application[]; total: number };

const reason = z.string().max(200);
/** Playwright adds the f part after the first page load. */
const ref = z.string().regex(/^(f[0-9]{1,5})?e[0-9]{1,5}$/);
const field = z.string().max(1000);

/**
 * The only actions Claude can ask for while it browses (TRD 3.2). None of them
 * touches a form.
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

/**
 * The only answer Claude can give about an application form. It names a saved
 * answer for each field and never writes one. There is no action that clicks
 * or submits.
 */
export const formAnswersSchema = z.strictObject({
  fields: z
    .array(
      z.strictObject({
        ref,
        source: z.enum(['profile', 'qa', 'cv']),
        /** A profile key, a Q&A id, or "" for the CV. */
        key: z.string().max(40),
      }),
    )
    .max(60),
  reason,
});
export type FormAnswers = z.infer<typeof formAnswersSchema>;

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

const portalHosts: [RegExp, Portal][] = [
  [/(^|\.)linkedin\.com$/, 'linkedin'],
  [/(^|\.)jobstreet\.com(\.ph)?$/, 'jobstreet'],
  [/(^|\.)indeed\.com$/, 'indeed_ph'],
  [/(^|\.)kalibrr\.(com|ph)$/, 'kalibrr'],
  [/(^|\.)greenhouse\.io$/, 'greenhouse'],
  [/(^|\.)lever\.co$/, 'lever'],
  [/(^|\.)ashbyhq\.com$/, 'ashby'],
];

/** Reads the portal from a pasted link. */
export function portalOf(link: string) {
  if (!URL.canParse(link)) return undefined;
  const { hostname } = new URL(link);
  return portalHosts.find(([host]) => host.test(hostname))?.[1];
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
  /** True when runs search the local test portal, so openings are made up. */
  test_portal: boolean;
};
