/** What the agent needs to know about one portal. */
export type PortalAdapter = {
  portal: 'kalibrr';
  /** The agent's tab never leaves this origin. */
  origin: string;
  searchUrl: (query: string, location: string) => string;
  isJobUrl: (url: string) => boolean;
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
});
