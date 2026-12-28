const maxLength = 40_000;

// Every length is bounded: a hostile page could otherwise make these take minutes.
const email = /[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63})+/g;
const phone =
  /(?<!\d)(\+\d{1,3}[\s-]?\d[\d\s()-]{6,20}\d|09\d{2}[\s-]?\d{3}[\s-]?\d{4}|\(0\d{1,2}\)\s?\d{3,4}[\s-]?\d{4})(?!\d)/g;

/**
 * Prepares page text for Claude. `secrets` are exact values to remove:
 * password fields, cookies, and the user's own email and phone.
 */
export function sanitize(text: string, secrets: string[] = []) {
  let clean = text;
  const longestFirst = [...secrets].sort((a, b) => b.length - a.length);
  for (const secret of longestFirst) {
    if (secret.trim().length >= 4) {
      clean = clean.replaceAll(secret, '[removed]');
    }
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
