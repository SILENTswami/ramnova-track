import { KINDS, dedupe } from '../shared/sheets.js';
import { baseKey, cleanName, lineAmount, nameKey, round2 } from '../shared/text.js';
import { bad, deleteBills, insert, newId, now, update } from './db.js';
import { rematch } from './rematch.js';

const filled = (v) => v != null && v !== '';
const COUNTER = new Set(['OTC', 'COUNTER', 'COUNTER SALE', 'SELF', 'NONE', 'NA', 'N A']);

function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Names already on file that look like a misspelling of a new one. Different numbers (150MG, 300MG) are never "similar". */
function lookalikes(newNames, existing) {
  const digits = (s) => s.replace(/[^\d]/g, '');
  return newNames.slice(0, 200).flatMap((name) => {
    const key = nameKey(name);
    if (key.length < 8) return [];
    const hit = existing.find((e) => e.name_key !== key && digits(e.name_key) === digits(key) && distance(key, e.name_key, 2) <= 2);
    return hit ? [{ name, existing: hit.name }] : [];
  });
}

/**
 * Looks names up, and queues an INSERT the first time an unknown one is needed.
 * With a code from the billing software, the code is tried first, so a renamed shop still matches;
 * a record found by name that has no code yet is given this one.
 * With `codesDiffer`, the same name under two codes is two records (two shops can share a name); the second carries its code in its name.
 */
function registry(table, prefix, rows, stmts, { packs = false, codesDiffer = false } = {}) {
  const byKey = new Map(rows.map((r) => [r.name_key, r]));
  const byCode = new Map(rows.filter((r) => r.code).map((r) => [String(r.code), r]));
  // Medicines also match without their pack size, but only when that leaves exactly one medicine.
  const byBase = new Map();
  const remember = (r) => { if (packs) { const k = baseKey(r.name); byBase.set(k, byBase.has(k) && byBase.get(k) !== r ? null : r); } };
  rows.forEach(remember);
  const added = [];
  const clash = (row, code) => codesDiffer && code != null && code !== '' && row?.code && String(row.code) !== String(code);
  const find = (name, code) => {
    const hit = (code != null && code !== '' && byCode.get(String(code))) || byKey.get(nameKey(name)) || (packs && byBase.get(baseKey(name))) || undefined;
    return clash(hit, code) ? undefined : hit;
  };
  return {
    added,
    find,
    /** Another record that has exactly this name, if the one in use isn't it. */
    namesake: (name, row) => { const other = byKey.get(nameKey(name)); return other && other !== row ? other : null; },
    ensure(name, extra = {}, code = null) {
      code = code == null || code === '' ? null : String(code);
      let row = find(name, code);
      if (!row) {
        const label = byKey.has(nameKey(name)) ? `${cleanName(name)} [${code}]` : cleanName(name);
        row = { id: newId(prefix), name: label, name_key: nameKey(label), created_at: now(), ...extra, ...(code ? { code } : {}) };
        byKey.set(row.name_key, row);
        remember(row);
        added.push(row.name);
        stmts.push(insert(table, row));
      } else if (code && !row.code) {
        row.code = code;
        stmts.push(update(table, row.id, { code }));
      }
      if (code) byCode.set(code, row);
      return row;
    },
  };
}

/**
 * Checks (dryRun) or saves an import. Everything is written in one go, so a failure leaves the data untouched.
 * options: { createMissing, duplicates: 'skip' | 'replace' }
 */
export async function runImport(db, { kind, records, filename, options = {}, dryRun, userName }) {
  if (!Object.hasOwn(KINDS, kind)) throw bad('Unknown kind of sheet.');
  if (!Array.isArray(records) || !records.length) throw bad('There are no usable rows in this sheet.');
  if (records.length > 50000) throw bad('That’s more than 50,000 rows. Split the sheet and import it in parts.');
  for (const r of records) for (const f of KINDS[kind].fields) {
    const v = r[f.key];
    if (f.required && !filled(v)) throw bad(`Row ${r.row}: ${f.label} is missing.`);
    if (filled(v) && f.type === 'number' && !Number.isFinite(v)) throw bad(`Row ${r.row}: ${f.label} is not a number.`);
    if (filled(v) && f.type === 'date' && !/^\d{4}-\d\d-\d\d$/.test(v)) throw bad(`Row ${r.row}: ${f.label} is not a date.`);
    if (filled(v) && (f.type === 'name' || f.type === 'text') && !nameKey(v) && f.required) throw bad(`Row ${r.row}: ${f.label} has no letters or numbers in it.`);
  }
  const importId = newId('imp');
  const stmts = [];
  const result = kind === 'bills' ? await importBills(db, records, options, importId, stmts)
    : kind === 'assignments' ? await importAssignments(db, records, stmts)
      : await importMasters(db, kind, records, stmts);
  const { scope, ...summary } = result;
  if (summary.learned) delete summary.learned.scope;
  if (dryRun) return { ...summary, dryRun: true };

  const log = insert('imports', {
    id: importId, kind, filename: String(filename ?? '').slice(0, 200), added: summary.added, updated: summary.updated, skipped: summary.skipped,
    user_name: userName, created_at: now(),
  });
  await db.batch([log, ...stmts]);
  const matched = await rematch(db, kind === 'bills' ? { importId } : scope);
  if (kind === 'bills' && scope) summary.rematched = (await rematch(db, scope)).changed;
  if (kind === 'bills') {
    summary.outcome = Object.fromEntries((await db.all(
      'SELECT l.status, COUNT(*) n FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE b.import_id=? GROUP BY l.status', [importId])).map((r) => [r.status, r.n]));
  } else summary.rematched = matched.changed;
  return { ...summary, importId };
}

async function importBills(db, records, { createMissing = true, duplicates = 'skip', learn = false, onlyLearn = false }, importId, stmts) {
  if (onlyLearn) return rememberSales(db, records, stmts);
  const [shopRows, medRows, doctorRows, billRows] = await Promise.all([
    db.all('SELECT id, name, name_key, code, city, area FROM shops'), db.all('SELECT id, name, name_key, code, rate, gst_pct, mrp, company_code FROM medicines'),
    db.all('SELECT id, name, name_key, code FROM doctors'), db.all('SELECT id, bill_no, bill_date, shop_id FROM bills'),
  ]);
  const taught = []; // [doctor, medicine, shop] for each line the sheet names a doctor on
  const shops = registry('shops', 'shp', shopRows, stmts, { codesDiffer: true });
  const meds = registry('medicines', 'med', medRows, stmts, { packs: true });
  const doctors = registry('doctors', 'doc', doctorRows, []);
  const billKey = (no, shopId) => `${String(no).trim().toUpperCase()}|${shopId}`;
  const existing = new Map(billRows.map((b) => [billKey(b.bill_no, b.shop_id), b]));
  const knownShops = new Set(shopRows.map((s) => s.id));
  const addressed = new Map(); // shops already on file whose city or area the sheet fills in
  const split = new Map(); // shops that share a name with another but have their own code
  const moved = []; // bills saved under the namesake before the two were told apart

  const unknown = { shops: new Set(), medicines: new Set(), doctors: new Set() };
  const bills = new Map();
  let skippedRows = 0;
  for (const r of records) {
    if (!shops.find(r.shop, r.shop_code)) unknown.shops.add(cleanName(r.shop));
    if (!meds.find(r.medicine, r.medicine_code)) unknown.medicines.add(cleanName(r.medicine));
    if (!createMissing && (!shops.find(r.shop, r.shop_code) || !meds.find(r.medicine, r.medicine_code))) { skippedRows++; continue; }
    const shop = shops.ensure(r.shop, { city: r.city ?? null, area: r.area ?? null }, r.shop_code);
    fillAddress(shop, r, knownShops.has(shop.id) ? addressed : null, stmts);
    const namesake = shops.namesake(r.shop, shop);
    if (namesake && !knownShops.has(shop.id)) split.set(shop.id, { name: cleanName(r.shop), codes: [namesake.code, shop.code], as: shop.name });
    const med = meds.ensure(r.medicine, { company: r.company ?? null, company_code: r.company_code ?? null, mrp: r.mrp ?? null, rate: r.rate ?? null, gst_pct: r.gst_pct ?? 5 }, r.medicine_code);
    if (filled(r.company_code) && !med.company_code) { med.company_code = r.company_code; stmts.push(update('medicines', med.id, { company_code: r.company_code })); }
    const key = billKey(r.bill_no, shop.id);
    if (!bills.has(key)) {
      let old = existing.get(key);
      if (!old && namesake) {
        const theirs = existing.get(billKey(r.bill_no, namesake.id));
        if (theirs?.bill_date === r.bill_date) { old = theirs; moved.push(theirs.id); stmts.push(update('bills', theirs.id, { shop_id: shop.id })); }
      }
      bills.set(key, { id: newId('bil'), bill_no: String(r.bill_no).trim(), bill_date: r.bill_date, shop_id: shop.id, lines: [], old: old?.id });
    }
    const bill = bills.get(key);
    const rate = r.rate ?? med.rate ?? null;
    // A taxable value is before GST. Without a GST column the line is kept at 0%, so that editing it doesn't add tax the sheet never had.
    const beforeGst = r.gst_pct == null && r.taxable != null && (r.amount == null || round2(r.taxable) === r.amount);
    const gst = beforeGst ? 0 : r.gst_pct ?? med.gst_pct ?? 0;
    const line = {
      id: newId('lin'), bill_id: bill.id, medicine_id: med.id, pos: bill.lines.length, batch: r.batch, expiry: r.expiry, qty: r.qty, free: r.free ?? 0,
      mrp: r.mrp ?? med.mrp ?? null, rate, discount_pct: r.discount_pct ?? 0, gst_pct: gst, scheme: r.scheme ?? null, net_rate: r.net_rate ?? null,
      // The sheet's amount, else its taxable value, else quantity × rate.
      amount: r.amount ?? r.taxable ?? lineAmount({ qty: r.qty, rate, discount_pct: r.discount_pct, gst_pct: gst, scheme: r.scheme, free: r.free }), status: 'none', reason: null, locked: 0,
    };
    let credit = null;
    if (filled(r.doctor)) {
      const doctor = doctors.find(r.doctor);
      if (doctor) { Object.assign(line, { status: 'matched', locked: 1 }); credit = insert('credits', { line_id: line.id, doctor_id: doctor.id, qty: line.qty, amount: line.amount, source: 'bill' }); taught.push([doctor.id, med.id, shop.id]); }
      else if (COUNTER.has(nameKey(r.doctor))) Object.assign(line, { status: 'counter', locked: 1 });
      else unknown.doctors.add(cleanName(r.doctor));
    }
    bill.lines.push({ line, credit });
  }

  let added = 0, updated = 0, skipped = 0, lines = 0, total = 0;
  const known = [];
  for (const bill of bills.values()) {
    if (bill.old && duplicates === 'skip') { skipped++; known.push(bill); continue; }
    if (bill.old) { updated++; stmts.push(...deleteBills('b.id=?', [bill.old])); } else added++;
    const sum = round2(bill.lines.reduce((t, l) => t + l.line.amount, 0));
    total += sum;
    lines += bill.lines.length;
    stmts.push(insert('bills', { id: bill.id, bill_no: bill.bill_no, bill_date: bill.bill_date, shop_id: bill.shop_id, total: sum, import_id: importId, created_at: now() }));
    for (const { line, credit } of bill.lines) { stmts.push(insert('bill_lines', line)); if (credit) stmts.push(credit); }
  }
  const dates = [...bills.values()].map((b) => b.bill_date).sort();
  const detailed = await fillDetails(db, known, stmts);
  const learned = learn ? await learnFrom(db, taught, stmts) : null;
  const returned = [...bills.values()].filter((b) => !(b.old && duplicates === 'skip')).flatMap((b) => b.lines).filter((l) => l.line.qty < 0);
  return {
    learned, scope: learned || moved.length ? { ...learned?.scope, billIds: moved } : undefined,
    addressed: addressed.size, detailed, split: [...split.values()], returns: returned.length, returnsTotal: round2(returned.reduce((t, l) => t + l.line.amount, 0)),
    added, updated, skipped, skippedRows, lines, total: round2(total), alreadyThere: [...bills.values()].filter((b) => b.old).length,
    from: dates[0] ?? null, to: dates.at(-1) ?? null,
    newShops: createMissing ? shops.added : [...unknown.shops], newMedicines: [...unknown.medicines], unknownDoctors: [...unknown.doctors],
    similar: [...lookalikes(createMissing ? shops.added : [...unknown.shops], shopRows), ...lookalikes([...unknown.medicines], medRows)],
  };
}

/**
 * Remembers who sold which medicine at which shop, from a sheet that names the doctors, without adding any bills.
 * It only ranks the suggestions on Needs decision. Names that aren't on file are left out, and reading a sheet again replaces what it said before.
 */
async function rememberSales(db, records, stmts) {
  const [shopRows, medRows, doctorRows] = await Promise.all(['shops', 'medicines', 'doctors'].map((t) => db.all(`SELECT id, name, name_key, code FROM ${t}`)));
  const shops = registry('shops', 'shp', shopRows, [], { codesDiffer: true }), meds = registry('medicines', 'med', medRows, [], { packs: true }), doctors = registry('doctors', 'doc', doctorRows, []);
  const sold = new Map(), unknown = new Set();
  let skippedRows = 0;
  for (const r of records) {
    const shop = shops.find(r.shop, r.shop_code), med = meds.find(r.medicine, r.medicine_code), doctor = filled(r.doctor) ? doctors.find(r.doctor) : null;
    if (!shop || !med || !doctor) { skippedRows++; if (filled(r.doctor) && !doctor && !COUNTER.has(nameKey(r.doctor))) unknown.add(cleanName(r.doctor)); continue; }
    const key = `${shop.id}|${med.id}|${doctor.id}`;
    sold.set(key, round2((sold.get(key) ?? 0) + r.qty));
  }
  const kept = [...sold].filter(([, qty]) => qty > 0);
  for (const [key, qty] of kept) stmts.push({ sql: 'INSERT INTO past_sales (shop_id, medicine_id, doctor_id, qty) VALUES (?,?,?,?) ON CONFLICT (shop_id, medicine_id, doctor_id) DO UPDATE SET qty=excluded.qty', args: [...key.split('|'), qty] });
  return { onlyLearn: true, remembered: kept.length, added: 0, updated: 0, skipped: 0, skippedRows, unknownDoctors: [...unknown] };
}

/**
 * Gives a shop the city and area written on the bill where it has none. An address typed in by hand is kept.
 * Sheets used to have only a city, which was saved as the area: that is replaced once the sheet has a real area.
 */
function fillAddress(shop, r, addressed, stmts) {
  const change = {};
  if (filled(r.city) && !filled(shop.city)) change.city = r.city;
  if (filled(r.area) && (!filled(shop.area) || (change.city && nameKey(shop.area) === nameKey(r.city) && nameKey(r.area) !== nameKey(r.city)))) change.area = r.area;
  if (!Object.keys(change).length) return;
  Object.assign(shop, change);
  stmts.push(update('shops', shop.id, change));
  addressed?.set(shop.id, shop);
}

/** For bills already entered and skipped: adds the scheme, discount, net rate, batch and expiry they lack. Amounts and doctors stay as they are. */
async function fillDetails(db, bills, stmts) {
  if (!bills.length) return 0;
  const saved = await db.all('SELECT id, bill_id, medicine_id, qty, batch, expiry, scheme, net_rate, discount_pct FROM bill_lines WHERE bill_id IN (SELECT value FROM json_each(?))', [JSON.stringify(bills.map((b) => b.old))]);
  const byBill = new Map();
  for (const l of saved) byBill.set(l.bill_id, [...(byBill.get(l.bill_id) ?? []), l]);
  let n = 0;
  for (const bill of bills) for (const { line } of bill.lines) {
    const rest = byBill.get(bill.old) ?? [];
    const same = rest.filter((l) => l.medicine_id === line.medicine_id && l.qty === line.qty);
    const hit = same.find((l) => l.batch === line.batch) ?? same[0];
    if (!hit) continue;
    rest.splice(rest.indexOf(hit), 1);
    const change = Object.fromEntries(['batch', 'expiry', 'scheme', 'net_rate', 'discount_pct'].filter((k) => !hit[k] && line[k]).map((k) => [k, line[k]]));
    if (Object.keys(change).length) { n++; stmts.push(update('bill_lines', hit.id, change)); }
  }
  return n;
}

/**
 * Turns "this doctor prescribed this medicine at this shop" into assignments and links that don't exist yet, and,
 * where a shop and medicine went to the same doctor on two or more lines and to nobody else, an "always this doctor" rule.
 * Existing links, stopped links and rules are left as they are.
 */
async function learnFrom(db, taught, stmts) {
  const [dm, ds, rules] = await Promise.all([db.all('SELECT doctor_id, medicine_id FROM doctor_medicines'), db.all('SELECT doctor_id, shop_id FROM doctor_shops'), db.all('SELECT shop_id, medicine_id FROM tie_rules UNION SELECT shop_id, medicine_id FROM split_rules')]);
  const haveDm = new Set(dm.map((r) => `${r.doctor_id}|${r.medicine_id}`)), haveDs = new Set(ds.map((r) => `${r.doctor_id}|${r.shop_id}`)), haveRule = new Set(rules.map((r) => `${r.shop_id}|${r.medicine_id}`));
  const newDm = new Set(), newDs = new Set(), votes = new Map();
  for (const [d, m, s] of taught) {
    if (!haveDm.has(`${d}|${m}`)) newDm.add(`${d}|${m}`);
    if (!haveDs.has(`${d}|${s}`)) newDs.add(`${d}|${s}`);
    const v = votes.get(`${s}|${m}`) ?? new Map(); v.set(d, (v.get(d) ?? 0) + 1); votes.set(`${s}|${m}`, v);
  }
  for (const k of newDm) { const [d, m] = k.split('|'); stmts.push({ sql: 'INSERT INTO doctor_medicines (doctor_id, medicine_id) VALUES (?,?) ON CONFLICT DO NOTHING', args: [d, m] }); }
  for (const k of newDs) { const [d, s] = k.split('|'); stmts.push({ sql: 'INSERT INTO doctor_shops (doctor_id, shop_id) VALUES (?,?) ON CONFLICT DO NOTHING', args: [d, s] }); }
  let ruleCount = 0;
  for (const [k, v] of votes) {
    if (v.size !== 1 || haveRule.has(k)) continue;
    const [[d, n]] = [...v];
    if (n < 2) continue;
    const [s, m] = k.split('|');
    stmts.push({ sql: 'INSERT INTO tie_rules (shop_id, medicine_id, doctor_id) VALUES (?,?,?) ON CONFLICT DO NOTHING', args: [s, m, d] });
    ruleCount++;
  }
  return { medicines: newDm.size, shops: newDs.size, rules: ruleCount, scope: { medicineIds: [...new Set(taught.map((t) => t[1]))], shopIds: [...new Set(taught.map((t) => t[2]))] } };
}

async function importAssignments(db, records, stmts) {
  const [doctorRows, medRows, shopRows, dm, ds] = await Promise.all([
    db.all('SELECT id, name, name_key FROM doctors'), db.all('SELECT id, name, name_key FROM medicines'), db.all('SELECT id, name, name_key FROM shops'),
    db.all('SELECT doctor_id, medicine_id FROM doctor_medicines'), db.all('SELECT doctor_id, shop_id FROM doctor_shops'),
  ]);
  const doctors = registry('doctors', 'doc', doctorRows, stmts);
  const meds = registry('medicines', 'med', medRows, stmts, { packs: true });
  const shops = registry('shops', 'shp', shopRows, stmts);
  const have = new Set([...dm.map((r) => `${r.doctor_id}|${r.medicine_id}`), ...ds.map((r) => `${r.doctor_id}|${r.shop_id}`)]);
  const links = new Map();
  for (const r of records) {
    const doctor = doctors.ensure(r.doctor);
    if (filled(r.medicine)) {
      const m = meds.ensure(r.medicine);
      const key = `${doctor.id}|${m.id}`;
      links.set(key, { table: 'doctor_medicines', col: 'medicine_id', doctor: doctor.id, other: m.id, target: r.target_qty ?? links.get(key)?.target ?? null, start: r.start_date });
    }
    if (filled(r.shop)) {
      const s = shops.ensure(r.shop);
      links.set(`${doctor.id}|${s.id}`, { table: 'doctor_shops', col: 'shop_id', doctor: doctor.id, other: s.id, start: r.start_date });
    }
  }
  let added = 0, updated = 0;
  for (const [key, l] of links) {
    if (have.has(key)) updated++; else added++;
    stmts.push(l.table === 'doctor_medicines'
      ? { sql: `INSERT INTO doctor_medicines (doctor_id, medicine_id, target_qty, start_date) VALUES (?,?,?,?)
            ON CONFLICT (doctor_id, medicine_id) DO UPDATE SET target_qty=COALESCE(excluded.target_qty, target_qty), start_date=COALESCE(excluded.start_date, start_date), end_date=NULL`, args: [l.doctor, l.other, l.target, l.start ?? null] }
      : { sql: `INSERT INTO doctor_shops (doctor_id, shop_id, start_date) VALUES (?,?,?)
            ON CONFLICT (doctor_id, shop_id) DO UPDATE SET start_date=COALESCE(excluded.start_date, start_date), end_date=NULL`, args: [l.doctor, l.other, l.start ?? null] });
  }
  return {
    added, updated, skipped: 0, newDoctors: doctors.added, newMedicines: meds.added, newShops: shops.added,
    similar: [...lookalikes(doctors.added, doctorRows), ...lookalikes(shops.added, shopRows), ...lookalikes(meds.added, medRows)],
    scope: {
      medicineIds: [...new Set([...links.values()].filter((l) => l.col === 'medicine_id').map((l) => l.other))],
      shopIds: [...new Set([...links.values()].filter((l) => l.col === 'shop_id').map((l) => l.other))],
    },
  };
}

async function importMasters(db, kind, records, stmts) {
  const prefix = { doctors: 'doc', shops: 'shp', medicines: 'med' }[kind];
  const rows = await db.all(`SELECT id, name, name_key, code FROM ${kind}`);
  const existing = new Map(rows.map((r) => [r.name_key, r]));
  // A row with a code finds its record by code first, so a name changed in Excel renames the record instead of adding a second one.
  const byCode = new Map(rows.filter((r) => r.code).map((r) => [String(r.code), r]));
  const reps = registry('reps', 'rep', kind === 'doctors' ? await db.all('SELECT id, name, name_key FROM reps') : [], stmts);
  const unique = dedupe(records);
  const fresh = [];
  let added = 0, updated = 0;
  for (const r of unique) {
    const row = {};
    for (const f of KINDS[kind].fields) if (f.key !== 'name' && f.key !== 'rep' && filled(r[f.key])) row[f.key] = r[f.key];
    if (filled(r.rep)) row.rep_id = reps.ensure(r.rep).id;
    const old = (filled(r.code) && byCode.get(String(r.code))) || existing.get(nameKey(r.name));
    if (old && old.name_key !== nameKey(r.name) && !existing.has(nameKey(r.name))) { row.name = cleanName(r.name); row.name_key = nameKey(r.name); }
    if (!old) { added++; fresh.push(r.name); stmts.push(insert(kind, { id: newId(prefix), name: cleanName(r.name), name_key: nameKey(r.name), created_at: now(), ...row })); }
    else if (Object.keys(row).length) { updated++; stmts.push(update(kind, old.id, row)); }
  }
  return { added, updated, skipped: records.length - added - updated, repeated: records.length - unique.length, newReps: reps.added, similar: lookalikes(fresh, [...existing.values()]), scope: {} };
}
