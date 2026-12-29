import { PORTAL_POLICY, type Application } from '@jobpilot/shared';

/** Links come from scraped pages, so only http and https are ever linked. */
export function safeUrl(link: string | null) {
  if (!link || !URL.canParse(link)) return undefined;
  return /^https?:$/.test(new URL(link).protocol) ? link : undefined;
}

export const isTestPortal = (link: string) =>
  URL.canParse(link) && new URL(link).hostname === '127.0.0.1';

export const portalName = (row: Application) =>
  isTestPortal(row.external_url)
    ? 'Test portal (demo)'
    : PORTAL_POLICY[row.portal].name;

/** "waiting_for_user" to "Waiting for user" */
export const label = (value: string) =>
  value === 'found'
    ? 'Saved'
    : value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');

/** A plain date must not move to the day before in another time zone. */
export const formatDate = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-PH', {
    dateStyle: 'medium',
  });

export const formatDateTime = (time: string) =>
  new Date(time).toLocaleString('en-PH', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

/** ISO time to the local value of a datetime-local input. */
export function toLocalInput(time: string | null) {
  if (!time) return '';
  const date = new Date(time);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
