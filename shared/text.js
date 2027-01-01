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

/**
 * The share of the rate a shop pays under a scheme: "9+1" is ten for the price of nine, so 0.9.
 * Only when no free units are listed: where they are, the scheme was given as goods and the rate stays whole.
 */
export function schemeShare(scheme, free) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*\+\s*(\d+(?:\.\d+)?)\s*$/.exec(scheme ?? '');
  return m && !Number(free) && Number(m[1]) > 0 ? Number(m[1]) / (Number(m[1]) + Number(m[2])) : 1;
}

/** Amount of one bill line: quantity × rate, less scheme and discount, plus GST. */
export function lineAmount({ qty, rate, discount_pct = 0, gst_pct = 0, scheme = null, free = 0 }) {
  return round2((qty || 0) * (rate || 0) * schemeShare(scheme, free) * (1 - (discount_pct || 0) / 100) * (1 + (gst_pct || 0) / 100));
}

/** True when nothing that sets the price per unit differs between a saved line and its edited form. */
export const samePrice = (a, b) => a.medicine_id === b.medicine_id && (a.scheme ?? '').trim() === (b.scheme ?? '').trim()
  && ['rate', 'discount_pct', 'gst_pct', 'free'].every((k) => Number(a[k] || 0) === Number(b[k] || 0));

/** Amount of an edited line. The billed price is kept unless the price itself was changed, so opening and saving an imported bill never alters it. */
export const editedAmount = (line, saved) => (saved?.qty && samePrice(line, saved) ? round2((saved.amount * (Number(line.qty) || 0)) / saved.qty) : lineAmount(line));

/** Area and city in one line, without repeating a city already in the area. */
export const address = ({ area, city }) => [area, nameKey(city) === nameKey(area) ? null : city].filter(Boolean).join(', ');
