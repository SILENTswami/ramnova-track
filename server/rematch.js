import { decideLine, splitByPercent } from '../shared/match.js';

const marks = (list) => list.map(() => '?').join(',');
const names = (edits = [], kind) => edits.filter((e) => e.kind === kind).map((e) => e.doctor_id);
const groupBy = (rows, key) => {
  const map = new Map();
  for (const r of rows) { const k = r[key]; if (!map.has(k)) map.set(k, []); map.get(k).push(r); }
  return map;
};

/**
 * Works out the doctor again for bill lines, skipping any line a person has settled by hand.
 * Scope: { shopIds, medicineIds } (either matches), { pair: { shop_id, medicine_id } }, { pairs: [...] }, { billIds }, { importId } or { all: true }.
 */
export async function rematch(db, scope) {
  const where = [];
  const args = [];
  const add = (column, list) => { if (list?.length) { where.push(`${column} IN (${marks(list)})`); args.push(...list); } };
  add('b.shop_id', scope.shopIds);
  add('l.medicine_id', scope.medicineIds);
  add('b.id', scope.billIds);
  for (const p of scope.pairs ?? (scope.pair ? [scope.pair] : [])) { where.push('(b.shop_id = ? AND l.medicine_id = ?)'); args.push(p.shop_id, p.medicine_id); }
  if (scope.importId) { where.push('b.import_id = ?'); args.push(scope.importId); }
  if (!where.length && !scope.all) return { checked: 0, changed: 0 };

  const from = `FROM bill_lines l JOIN bills b ON b.id = l.bill_id`, wanted = `WHERE l.locked = 0 ${where.length ? `AND (${where.join(' OR ')})` : ''}`;
  const [lines, credits, medicineLinks, shopLinks, rules, splits, edits] = await Promise.all([
    db.all(`SELECT l.id, l.medicine_id, l.qty, l.amount, l.status, l.reason, b.shop_id, b.bill_date ${from} ${wanted}`, args),
    db.all(`SELECT c.* ${from} JOIN credits c ON c.line_id = l.id ${wanted}`, args),
    db.all('SELECT * FROM doctor_medicines'),
    db.all('SELECT * FROM doctor_shops'),
    db.all('SELECT * FROM tie_rules'),
    db.all('SELECT * FROM split_rules'),
    db.all('SELECT * FROM suggestion_edits'),
  ]);
  const byMedicine = groupBy(medicineLinks, 'medicine_id');
  const byShop = groupBy(shopLinks, 'shop_id');
  const pairOf = (r) => `${r.shop_id}|${r.medicine_id}`;
  const keyed = (rows) => groupBy(rows.map((r) => ({ ...r, pair: pairOf(r) })), 'pair');
  const ruleFor = new Map(rules.map((r) => [pairOf(r), r.doctor_id])), splitFor = keyed(splits), editsFor = keyed(edits), creditsFor = groupBy(credits, 'line_id');
  const same = (a, b) => a.length === b.length && a.every((x) => b.some((y) => x.doctor_id === y.doctor_id && x.qty === y.qty && x.amount === y.amount && x.source === y.source));

  const stmts = [];
  let changed = 0;
  for (const line of lines) {
    const d = decideLine({
      date: line.bill_date, medicineLinks: byMedicine.get(line.medicine_id), shopLinks: byShop.get(line.shop_id),
      ruleDoctorId: ruleFor.get(pairOf(line)), ruleShares: splitFor.get(pairOf(line)),
      removed: names(editsFor.get(pairOf(line)), 'removed'), added: names(editsFor.get(pairOf(line)), 'added'),
    });
    const parts = (d.shares ? splitByPercent(line, d.shares) : d.doctorId ? [{ doctor_id: d.doctorId, qty: line.qty, amount: line.amount }] : []).map((p) => ({ ...p, source: d.source }));
    if (d.status === line.status && d.reason === line.reason && same(parts, creditsFor.get(line.id) ?? [])) continue;
    changed++;
    stmts.push({ sql: 'DELETE FROM credits WHERE line_id=?', args: [line.id] });
    stmts.push({ sql: 'UPDATE bill_lines SET status=?, reason=? WHERE id=?', args: [d.status, d.reason, line.id] });
    for (const p of parts) stmts.push({ sql: 'INSERT INTO credits (line_id, doctor_id, qty, amount, source) VALUES (?,?,?,?,?)', args: [line.id, p.doctor_id, p.qty, p.amount, p.source] });
  }
  await db.batch(stmts);
  return { checked: lines.length, changed };
}
