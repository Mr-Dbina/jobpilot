const maxLength = 40_000;

// Every length is bounded: a hostile page could otherwise make these take minutes.
const email = /[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63})+/g;
const phone =
  /(?<!\d)(\+\d{1,3}[\s-]?\d[\d\s()-]{6,20}\d|09\d{2}[\s-]?\d{3}[\s-]?\d{4}|\(0\d{1,2}\)\s?\d{3,4}[\s-]?\d{4})(?!\d)/g;

const nameLike = String.raw`[\p{L}][\p{L}.'’-]{0,24}`;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const token = (part: string) =>
  part.endsWith('.')
    ? `${escape(part.slice(0, -1))}\\.?`
    : escape(part);

function namePattern(name: string) {
  const tokens = name.trim().split(/\s+/);
  const first = tokens[0];
  if (!first) return null;
  if (tokens.length === 1) {
    return new RegExp(
      `(?<![\\p{L}\\p{N}])${token(first)}(?![\\p{L}\\p{N}])`,
      'giu',
    );
  }
  const last = tokens.at(-1) ?? '';
  const middle = `(?:\\s+${nameLike}){0,2}`;
  const forward = `${token(first)}${middle}\\s+${token(last)}`;
  const reverse = `${token(last)}(?:,\\s*|\\s+)${token(first)}(?:\\s+${nameLike}){0,2}`;
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${forward}|${reverse})(?![\\p{L}\\p{N}])`,
    'giu',
  );
}

/**
 * Prepares page text for Claude. `secrets` are exact values to remove:
 * password fields, cookies, and the user's own email and phone. `names`
 * also match any case, spacing, middle name or name order.
 */
export function sanitize(
  text: string,
  secrets: string[] = [],
  names: string[] = [],
) {
  let clean = text;
  const longestFirst = [...secrets].sort((a, b) => b.length - a.length);
  for (const secret of longestFirst) {
    if (secret.trim().length >= 4) {
      clean = clean.replaceAll(secret, '[removed]');
    }
  }
  for (const name of names) {
    if (name.trim().length < 3) continue;
    const pattern = namePattern(name);
    if (pattern) clean = clean.replace(pattern, '[removed]');
  }
  clean = clean
    .replace(email, '[email]')
    .replace(phone, '[phone]')
    // Page text cannot close the delimiter around it.
    .replaceAll('<', '&lt;');
  return clean.length > maxLength
    ? `${clean.slice(0, maxLength)}\n[page cut here]`
    : clean;
}
