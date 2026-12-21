import { round2 } from './text.js';

/** A link counts on a date if it had started by then and had not yet been stopped. */
export const activeOn = (link, date) => (!link.start_date || date >= link.start_date) && (!link.end_date || date < link.end_date);

/**
 * Decides who a bill line belongs to.
 *
 * A doctor is a candidate when, on the bill's date, the medicine was assigned to them AND they were linked to the shop.
 * One candidate: credit them. Several: use the saved tie rule, or leave it for a person to decide. None: say why.
 */
export function decideLine({ date, medicineLinks = [], shopLinks = [], ruleDoctorId = null }) {
  const byMedicine = new Set(medicineLinks.filter((l) => activeOn(l, date)).map((l) => l.doctor_id));
  const byShop = new Set(shopLinks.filter((l) => activeOn(l, date)).map((l) => l.doctor_id));
  const candidates = [...byMedicine].filter((id) => byShop.has(id));

  if (candidates.length === 1) return { status: 'matched', reason: null, doctorId: candidates[0], source: 'auto' };
  if (candidates.length > 1) {
    if (ruleDoctorId && candidates.includes(ruleDoctorId)) return { status: 'matched', reason: null, doctorId: ruleDoctorId, source: 'rule' };
    return { status: 'review', reason: 'several_doctors', doctorId: null, source: null };
  }
  const reason = !byMedicine.size ? 'medicine_not_assigned' : !byShop.size ? 'shop_not_linked' : 'no_doctor_in_common';
  return { status: 'none', reason, doctorId: null, source: null };
}

/**
 * Shares a line between doctors by quantity. Amounts follow the quantities and always add up to the line's amount exactly.
 * Throws a readable message if the quantities don't add up.
 */
export function splitLine(line, shares) {
  const kept = shares.filter((s) => s.doctor_id && Number(s.qty) !== 0);
  if (!kept.length) throw new Error('Choose at least one doctor.');
  if (new Set(kept.map((s) => s.doctor_id)).size !== kept.length) throw new Error('The same doctor is listed twice.');
  if (kept.some((s) => !Number.isFinite(Number(s.qty)) || Math.sign(s.qty) !== Math.sign(line.qty))) throw new Error('Each quantity must be a number above zero.');
  const sum = round2(kept.reduce((t, s) => t + Number(s.qty), 0));
  if (sum !== round2(line.qty)) throw new Error(`The quantities add up to ${sum}, but the bill has ${line.qty}.`);
  let left = line.amount;
  return kept.map((s, i) => {
    const amount = i === kept.length - 1 ? round2(left) : round2((line.amount * s.qty) / line.qty);
    left = round2(left - amount);
    return { doctor_id: s.doctor_id, qty: Number(s.qty), amount };
  });
}
