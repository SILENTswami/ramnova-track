export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * The form of a name used to decide whether two names are the same thing.
 * "R.K. MEDICAL HALL" and "R K Medical Hall" match; so do "X TAB 10T" and "X TAB 10T <Net>".
 */
export function nameKey(name) {
  return String(name ?? '')
    .toUpperCase()
    .replace(/<\s*NET\s*>/g, ' ')
    .replace(/&/g, ' AND ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ') // keep the point in "2.5MG", drop it in "R.K."
    .replace(/[^\p{L}\p{M}\p{N}+%.]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const PACK = /^(\d+X)?\d+(\.\d+)?(T|C|S|TAB|TABS|CAP|CAPS|VAI|VIAL|PHI|AMP|ML|G|GM|GMS)$/;
/**
 * A medicine name without its pack size at the end, so the billing export's "DEMOLIV 300MG TAB" finds
 * "DEMOLIV 300MG TAB 10T". The strength stays: 300MG never matches 150MG.
 */
export function baseKey(name) {
  const words = nameKey(name).split(' ');
  while (words.length > 1 && PACK.test(words.at(-1))) words.pop();
  return words.join(' ');
}

/** Billing software pads the doctor's name to a fixed width and puts a second field after the gap ("NAME      SELF"). */
export const firstField = (value) => String(value ?? '').trim().split(/\s{3,}/)[0];

export const cleanName = (name) => String(name ?? '').replace(/<\s*NET\s*>/gi, ' ').replace(/\s+/g, ' ').trim();

/** Amount of one bill line: quantity × rate, less discount, plus GST. */
export function lineAmount({ qty, rate, discount_pct = 0, gst_pct = 0 }) {
  return round2((qty || 0) * (rate || 0) * (1 - (discount_pct || 0) / 100) * (1 + (gst_pct || 0) / 100));
}
