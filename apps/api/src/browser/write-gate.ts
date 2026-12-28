const privateHost =
  /^(localhost|.*\.localhost|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|\[(::|::1|::ffff:.*|f[cde].*)\])$/;

/**
 * Says why the agent's browser must not send a request, or undefined when it
 * may. No portal has an exception for writes.
 */
// shortcut: names that resolve to private addresses pass; check resolved addresses before enabling a live portal
export function blockReason(
  method: string,
  link: string,
  isDocument: boolean,
  origin: string | undefined,
) {
  if (method !== 'GET') return 'write';
  const url = new URL(link);
  if (url.origin === origin) return undefined;
  if (privateHost.test(url.hostname)) return 'private address';
  if (isDocument) return 'outside the portal';
  return undefined;
}
