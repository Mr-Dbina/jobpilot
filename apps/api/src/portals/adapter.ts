import type { PortalAnswer } from '../browser/browser-manager.ts';

/** What the agent needs to know about one portal. */
export type PortalAdapter = {
  portal: 'kalibrr';
  /** The agent's tab never leaves this origin. */
  origin: string;
  searchUrl: (query: string, location: string) => string;
  isJobUrl: (url: string) => boolean;
  /** The page with the application form of a job. */
  formUrl: (jobUrl: string) => string;
  /** CSS selector of that form. */
  form: string;
  /** Reads the portal's answer. Anything unclear is not a success. */
  wasAccepted: (answer: PortalAnswer) => boolean;
  /** The portal's own words when it refuses, or "". */
  refusal: (answer: PortalAnswer) => string;
};

// The database has no portal name for the test portal, so it stands in for
// Kalibrr. There is no live Kalibrr adapter yet.
export const testPortalAdapter = (origin: string): PortalAdapter => ({
  portal: 'kalibrr',
  origin,
  searchUrl: (query, location) =>
    `${origin}/jobs?${new URLSearchParams({ q: query, location }).toString()}`,
  isJobUrl: (link) => {
    const url = new URL(link);
    return url.origin === origin && /^\/jobs\/\d+$/.test(url.pathname);
  },
  formUrl: (jobUrl) => `${origin}${new URL(jobUrl).pathname}/apply`,
  form: 'form#application',
  wasAccepted: ({ status, location }) =>
    status === 303 && /\/jobs\/\d+\/applied$/.test(location ?? ''),
  refusal: ({ body }) =>
    (/role="alert">([^<]{1,300})</.exec(body)?.[1] ?? '')
      .replaceAll('&quot;', '"')
      .replaceAll('&lt;', '<')
      .replaceAll('&amp;', '&'),
});
