import { decideLine } from '../shared/match.js';

const marks = (list) => list.map(() => '?').join(',');
const groupBy = (rows, key) => {
  const map = new Map();
  for (const r of rows) { const k = r[key]; if (!map.has(k)) map.set(k, []); map.get(k).push(r); }
  return map;
};

/**
 * Works out the doctor again for bill lines, skipping any line a person has settled by hand.
 * Scope: { shopIds, medicineIds } (either matches), { billIds }, { importId } or { all: true }.
 */
export async function rematch(db, scope) {
  const where = [];
  const args = [];
  const add = (column, list) => { if (list?.length) { where.push(`${column} IN (${marks(list)})`); args.push(...list); } };
  add('b.shop_id', scope.shopIds);
  add('l.medicine_id', scope.medicineIds);
  add('b.id', scope.billIds);
  if (scope.importId) { where.push('b.import_id = ?'); args.push(scope.importId); }
  if (!where.length && !scope.all) return { checked: 0, changed: 0 };

  const [lines, medicineLinks, shopLinks, rules] = await Promise.all([
    db.all(`SELECT l.id, l.medicine_id, l.qty, l.amount, l.status, l.reason, b.shop_id, b.bill_date,
              (SELECT doctor_id FROM credits c WHERE c.line_id = l.id) AS doctor_id,
              (SELECT source FROM credits c WHERE c.line_id = l.id) AS source
            FROM bill_lines l JOIN bills b ON b.id = l.bill_id
            WHERE l.locked = 0 ${where.length ? `AND (${where.join(' OR ')})` : ''}`, args),
    db.all('SELECT * FROM doctor_medicines'),
    db.all('SELECT * FROM doctor_shops'),
    db.all('SELECT * FROM tie_rules'),
  ]);
  const byMedicine = groupBy(medicineLinks, 'medicine_id');
  const byShop = groupBy(shopLinks, 'shop_id');
  const ruleFor = new Map(rules.map((r) => [`${r.shop_id}|${r.medicine_id}`, r.doctor_id]));

  const stmts = [];
  let changed = 0;
  for (const line of lines) {
    const d = decideLine({
      date: line.bill_date, medicineLinks: byMedicine.get(line.medicine_id), shopLinks: byShop.get(line.shop_id),
      ruleDoctorId: ruleFor.get(`${line.shop_id}|${line.medicine_id}`),
    });
    if (d.status === line.status && d.reason === line.reason && d.doctorId === line.doctor_id && d.source === line.source) continue;
    changed++;
    stmts.push({ sql: 'DELETE FROM credits WHERE line_id=?', args: [line.id] });
    stmts.push({ sql: 'UPDATE bill_lines SET status=?, reason=? WHERE id=?', args: [d.status, d.reason, line.id] });
    if (d.doctorId) stmts.push({ sql: 'INSERT INTO credits (line_id, doctor_id, qty, amount, source) VALUES (?,?,?,?,?)', args: [line.id, d.doctorId, line.qty, line.amount, d.source] });
  }
  await db.batch(stmts);
  return { checked: lines.length, changed };
}
