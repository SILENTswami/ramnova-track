import { round2 } from './text.js';

/** A link counts on a date if it had started by then and had not yet been stopped. */
export const activeOn = (link, date) => (!link.start_date || date >= link.start_date) && (!link.end_date || date < link.end_date);

/**
 * Decides who a bill line belongs to.
 *
 * A doctor is a candidate when, on the bill's date, the medicine was assigned to them AND they were linked to the shop.
 * One candidate: credit them. Several: use the saved tie rule, or leave it for a person to decide. None: say why.
 * `removed` are doctors a person ruled out for this medicine at this shop. `added` are doctors a person put forward: they count
 * once at least one doctor fits, so that a name added by hand is never passed over in silence.
 * `ruleShares` is a saved split, [{ doctor_id, pct }]. It applies only while every doctor in it is still a candidate.
 */
export function decideLine({ date, medicineLinks = [], shopLinks = [], ruleDoctorId = null, ruleShares = null, removed = [], added = [] }) {
  const byMedicine = new Set(medicineLinks.filter((l) => activeOn(l, date)).map((l) => l.doctor_id));
  const byShop = new Set(shopLinks.filter((l) => activeOn(l, date)).map((l) => l.doctor_id));
  const candidates = [...byMedicine].filter((id) => byShop.has(id) && !removed.includes(id));
  if (candidates.length) for (const id of added) if (!candidates.includes(id)) candidates.push(id);

  if (candidates.length === 1) return { status: 'matched', reason: null, doctorId: candidates[0], source: 'auto' };
  if (candidates.length > 1) {
    if (ruleDoctorId && candidates.includes(ruleDoctorId)) return { status: 'matched', reason: null, doctorId: ruleDoctorId, source: 'rule' };
    if (ruleShares?.length && ruleShares.every((s) => candidates.includes(s.doctor_id))) return { status: 'matched', reason: null, doctorId: null, shares: ruleShares, source: 'rule' };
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

/** Shares a line by percentage. The percentages must make 100; the last doctor takes what rounding leaves, so quantity and amount add up exactly. */
export function splitByPercent(line, shares) {
  const kept = shares.filter((s) => s.doctor_id);
  if (!kept.length) throw new Error('Choose at least one doctor.');
  if (new Set(kept.map((s) => s.doctor_id)).size !== kept.length) throw new Error('The same doctor is listed twice.');
  if (kept.some((s) => !Number.isFinite(Number(s.pct)) || Number(s.pct) <= 0)) throw new Error('Each percentage must be a number above zero.');
  const sum = round2(kept.reduce((t, s) => t + Number(s.pct), 0));
  if (sum !== 100) throw new Error(`The percentages add up to ${sum}, not 100.`);
  let qtyLeft = line.qty, left = line.amount;
  const parts = kept.map((s, i) => {
    const last = i === kept.length - 1;
    const qty = last ? round2(qtyLeft) : round2((line.qty * s.pct) / 100), amount = last ? round2(left) : round2((line.amount * s.pct) / 100);
    qtyLeft = round2(qtyLeft - qty); left = round2(left - amount);
    return { doctor_id: s.doctor_id, qty, amount };
  });
  if (parts.some((p) => Math.sign(p.qty) !== Math.sign(line.qty))) throw new Error('One of those percentages is too small for this quantity.');
  return parts;
}

/** Percentages for n doctors that are as even as two decimals allow and make exactly 100. */
export const evenPercents = (n) => { const each = Math.floor(10000 / n) / 100; return Array.from({ length: n }, (_, i) => (i ? each : round2(100 - each * (n - 1)))); };

/**
 * Sorts the candidates for a decision. `likely` is worth showing first, `others` also fit but with less to go on, `removed` were ruled out.
 * When somebody has sold this medicine at this shop before, they are the likely ones. When nobody has, `proven` is false and every doctor
 * whose links still run is shown.
 */
export function suggest(candidates) {
  const removed = candidates.filter((c) => c.removed);
  const fits = candidates.filter((c) => !c.removed && (c.added || (c.medicine && c.shop)));
  const proven = fits.some((c) => c.here > 0);
  let likely = fits.filter((c) => c.added || (proven ? c.here > 0 : !c.ended));
  if (!likely.length) likely = fits;
  return { proven, fits, likely, others: fits.filter((c) => !likely.includes(c)), removed };
}

/** Names the exact answer on a line: who gets how much. A tick is saved with this, so it stops counting by itself once the answer changes. */
export const answerKey = (status, credits) => [status, ...credits.map((c) => `${c.doctor_id}:${c.qty}`).sort()].join('|');

/**
 * Compares an answer with who is known to have sold this medicine at this shop before, [{ id, name, qty }].
 * good: exactly those doctors. look: somebody else did, or somebody is missing. unknown: there is nothing to compare with.
 */
export function verdict(doctorIds, past) {
  if (!past.length) return 'unknown';
  return past.length === doctorIds.length && past.every((p) => doctorIds.includes(p.id)) ? 'good' : 'look';
}
