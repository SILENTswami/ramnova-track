import { cleanName, firstField, lineAmount, nameKey, round2 } from './text.js';

/** The Excel formats RxTrail reads and writes. `aliases` are other headings we recognise, e.g. from billing software. */
export const KINDS = {
  bills: {
    label: 'Bills', hint: 'One row per medicine on the bill. A bill with three medicines takes three rows.',
    fields: [
      { key: 'bill_no', label: 'Bill No', type: 'text', required: true, carry: true, example: 'SB-1001', aliases: ['vno', 'vch no', 'voucher number', 'invoice no', 'invoice number', 'inv no', 'bill number', 'voucher no', 'vch no', 'bill', 'invoice', 'entry no'] },
      { key: 'bill_type', label: 'Bill Type', type: 'text', carry: true, example: 'SB', aliases: ['vtype', 'trntype', 'trn type', 'voucher type', 'vch type'] },
      { key: 'bill_date', label: 'Bill Date', type: 'date', required: true, carry: true, example: '2026-12-01', aliases: ['vdt', 'vch date', 'bill dt', 'date', 'invoice date', 'inv date', 'dt', 'voucher date'] },
      { key: 'shop', label: 'Shop', type: 'name', required: true, carry: true, example: 'City Medical Hall', aliases: ['cust name', 'party nm', 'shop name', 'chemist', 'chemist name', 'assigned chemist', 'party', 'party name', 'customer', 'customer name', 'store', 'retailer', 'account name', 'ledger name', 'particulars'] },
      { key: 'shop_code', label: 'Shop Code', type: 'text', carry: true, example: '8137', aliases: ['acno', 'ac no', 'account no', 'party code', 'cust code', 'customer code'] },
      { key: 'city', label: 'City', type: 'text', carry: true, example: 'Demo Town', aliases: ['town', 'cust city', 'party city'] },
      { key: 'area', label: 'Area', type: 'text', carry: true, example: 'Station Road', aliases: ['station', 'route', 'beat', 'address', 'location', 'cust area', 'party area'] },
      { key: 'medicine', label: 'Medicine', type: 'name', required: true, example: 'Novacef 200 Tab 10T', aliases: ['product', 'product name', 'item', 'item name', 'medicine name', 'description', 'item description', 'drug'] },
      { key: 'medicine_code', label: 'Medicine Code', type: 'text', example: '2171', aliases: ['itemc', 'item code', 'product code', 'itemcode'] },
      { key: 'company', label: 'Company', type: 'text', example: 'Nova Care', aliases: ['mfg', 'mfr', 'manufacturer', 'company name', 'make'] },
      { key: 'company_code', label: 'Company Code', type: 'text', example: '128', aliases: ['compcode', 'comp code'] },
      { key: 'batch', label: 'Batch', type: 'text', example: 'NC-2201', aliases: ['batch no', 'batch number', 'lot'] },
      { key: 'expiry', label: 'Expiry', type: 'text', example: '08/28', aliases: ['exp', 'expiry date', 'exp date'] },
      { key: 'qty', label: 'Qty', type: 'number', required: true, example: 20, aliases: ['quantity', 'qty sold', 'sale qty', 'billed qty', 'units'] },
      { key: 'free', label: 'Free', type: 'number', example: 2, aliases: ['fqty', 'f qty', 'free qty', 'bonus', 'scheme qty', 'fr qty'] },
      { key: 'scheme', label: 'Scheme', type: 'text', example: '', aliases: ['sch', 'offer', 'deal'] },
      { key: 'mrp', label: 'MRP', type: 'number', example: 210, aliases: ['m r p'] },
      { key: 'rate', label: 'Rate', type: 'number', example: 150, aliases: ['tr', 'trade rate', 'ptr', 'pts', 'price', 'sale rate', 'unit price', 's rate'] },
      { key: 'discount_pct', label: 'Discount %', type: 'number', example: 5, aliases: ['dis', 'disc %', 'disc', 'discount', 'dis %', 'd%', 'disc%'] },
      { key: 'net_rate', label: 'Net Rate', type: 'number', example: '', aliases: ['per unit rate', 'unit rate', 'rate per unit'] },
      { key: 'gst_pct', label: 'GST %', type: 'number', example: 5, aliases: ['gst', 'tax %', 'gst%', 'tax', 'igst %'] },
      { key: 'taxable', label: 'Taxable Value', type: 'number', example: '', aliases: ['taxable', 'taxable amt', 'taxable amount', 'taxable value'] },
      { key: 'amount', label: 'Amount', type: 'number', example: '', aliases: ['total', 'net amount', 'net amt', 'line total', 'value', 'total amount', 'amt'] },
      { key: 'doctor', label: 'Doctor', type: 'name', example: '', aliases: ['precriber name', 'prescriber name', 'prescriber', 'doctor name', 'prescribed by', 'dr', 'dr name'] },
    ],
  },
  assignments: {
    label: 'Assignments', hint: 'Each row gives a doctor a medicine, a shop, or both.',
    fields: [
      { key: 'doctor', label: 'Doctor', type: 'name', required: true, carry: true, example: 'Dr Asha Verma', aliases: ['doctor name', 'dr', 'dr name', 'prescriber'] },
      { key: 'medicine', label: 'Medicine', type: 'name', example: 'Novacef 200 Tab 10T', aliases: ['product', 'product name', 'item', 'item name', 'medicine name'] },
      { key: 'target_qty', label: 'Monthly Target', type: 'number', example: 60, aliases: ['target', 'target qty', 'monthly qty'] },
      { key: 'shop', label: 'Shop', type: 'name', example: 'City Medical Hall', aliases: ['shop name', 'chemist', 'chemist name', 'store', 'party', 'party name'] },
      { key: 'start_date', label: 'Count From', type: 'date', example: '', aliases: ['start date', 'from', 'from date', 'start'] },
    ],
  },
  doctors: {
    label: 'Doctors', hint: 'One row per doctor.',
    fields: [
      { key: 'name', label: 'Doctor', type: 'name', required: true, example: 'Dr Asha Verma', aliases: ['name', 'doctor name', 'dr name', 'dr', 'prescriber', 'prescriber name'] },
      { key: 'code', label: 'Code', type: 'text', example: '', aliases: ['p code', 'prescriber code', 'doctor code', 'dr code'] },
      { key: 'speciality', label: 'Speciality', type: 'text', example: 'Physician', aliases: ['specialty', 'specialization', 'specialisation', 'degree'] },
      { key: 'area', label: 'Area', type: 'text', example: 'Station Road', aliases: ['city', 'town', 'address', 'location'] },
      { key: 'phone', label: 'Phone', type: 'text', example: '', aliases: ['mobile', 'contact', 'contact no', 'phone no', 'mobile no'] },
      { key: 'rep', label: 'Rep', type: 'name', example: '', aliases: ['mr', 'mr name', 'medical rep', 'representative', 'rep name'] },
      { key: 'notes', label: 'Notes', type: 'text', example: '', aliases: ['remarks', 'note'] },
    ],
  },
  shops: {
    label: 'Shops', hint: 'One row per medical shop.',
    fields: [
      { key: 'name', label: 'Shop', type: 'name', required: true, example: 'City Medical Hall', aliases: ['name', 'shop name', 'chemist', 'chemist name', 'store', 'party', 'party name', 'customer name'] },
      { key: 'code', label: 'Code', type: 'text', example: '', aliases: ['acno', 'ac no', 'account no', 'party code', 'cust code', 'customer code', 'shop code'] },
      { key: 'city', label: 'City', type: 'text', example: 'Demo Town', aliases: ['town'] },
      { key: 'area', label: 'Area', type: 'text', example: 'Station Road', aliases: ['address', 'location', 'station', 'route', 'beat'] },
      { key: 'contact', label: 'Contact Person', type: 'text', example: '', aliases: ['owner', 'contact name', 'proprietor'] },
      { key: 'phone', label: 'Phone', type: 'text', example: '', aliases: ['mobile', 'contact', 'contact no', 'phone no', 'mobile no'] },
      { key: 'gstin', label: 'GSTIN', type: 'text', example: '', aliases: ['gst no', 'gst number', 'gst'] },
      { key: 'opening_balance', label: 'Opening Balance', type: 'number', example: 0, aliases: ['balance', 'outstanding', 'op balance', 'opening'] },
      { key: 'notes', label: 'Notes', type: 'text', example: '', aliases: ['remarks', 'note'] },
    ],
  },
  medicines: {
    label: 'Medicines', hint: 'One row per medicine. Repeated rows are joined into one.',
    fields: [
      { key: 'name', label: 'Medicine', type: 'name', required: true, example: 'Novacef 200 Tab 10T', aliases: ['name', 'product', 'product name', 'item', 'item name', 'medicine name', 'description'] },
      { key: 'code', label: 'Code', type: 'text', example: '', aliases: ['itemc', 'item code', 'product code', 'itemcode', 'medicine code'] },
      { key: 'company', label: 'Company', type: 'text', example: 'Nova Care', aliases: ['company name', 'mfg', 'mfr', 'manufacturer', 'make', 'division'] },
      { key: 'category', label: 'Category', type: 'text', example: 'Antibiotic', aliases: ['group', 'type', 'segment'] },
      { key: 'mrp', label: 'MRP', type: 'number', example: 210, aliases: ['m r p'] },
      { key: 'rate', label: 'Rate', type: 'number', example: 150, aliases: ['trade rate', 'sale rate', 'ptr', 'selling price', 'tr'] },
      { key: 'cost', label: 'Cost', type: 'number', example: 110, aliases: ['trade cost', 'purchase rate', 'pts', 'p rate', 'cost price'] },
      { key: 'gst_pct', label: 'GST %', type: 'number', example: 5, aliases: ['gst', 'tax', 'tax %', 'gst%'] },
      { key: 'rep_pct', label: 'Rep Incentive %', type: 'number', example: 0, aliases: ['mr %', 'mr commission', 'rep %', 'incentive %'] },
    ],
  },
};

const headKey = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();

/** Picks a column for each field from the headings: exact label first, then known aliases. A column is used once. */
export function autoMap(kind, headers) {
  const keys = headers.map(headKey);
  const used = new Set();
  const map = {};
  const take = (field, names) => {
    const i = keys.findIndex((k, idx) => k && !used.has(idx) && names.includes(k));
    if (i >= 0) { map[field.key] = i; used.add(i); }
  };
  const { fields } = KINDS[kind];
  for (const f of fields) take(f, [headKey(f.label)]);
  for (const f of fields) if (map[f.key] === undefined) take(f, f.aliases.map(headKey));
  return map;
}

/** Billing software puts the firm's name and address above the table, so look for the row that reads most like headings. */
export function findHeaderRow(kind, rows) {
  let best = { row: 0, score: 0 };
  rows.slice(0, 30).forEach((r, i) => {
    const score = Object.keys(autoMap(kind, r ?? [])).length;
    if (score > best.score) best = { row: i, score };
  });
  return best.row;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const isoDate = (y, m, d) => {
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || y > 2100 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
};

/** Reads a date the Indian way round (day first). Accepts Excel date numbers, 05/04/2026, 5-Apr-26 and 2026-04-05. */
export function parseDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isoDate(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === 'number') {
    if (v < 36526 || v > 73415) return null;
    return new Date(Math.round((Math.floor(v) - 25569) * 864e5)).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/);
  if (m) return isoDate(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[-/. ]*([a-z]{3})[a-z]*[-/., ]*(\d{4}|\d{2})(?!\d)/i);
  if (m && MONTHS[m[2].toLowerCase()]) return isoDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(s)) return parseDate(Number(s));
  return null;
}

/** Reads "₹1,20,000.50", "5%", "(250)" and "250 Cr" as well as plain numbers. Returns null when blank, NaN when unreadable. */
export function parseNumber(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  let s = String(v).trim();
  if (!s || s === '-') return null;
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s);
  s = s.replace(/rs\.?|inr|₹|,|%|\(|\)|\s|dr\.?$|^-/gi, '');
  return /^\d*\.?\d+$|^\d+\.$/.test(s) ? Number(s) * (negative ? -1 : 1) : NaN;
}

/** Bill types that are returns. Their quantities and amounts are counted as negative. */
export const RETURN_TYPES = /^(SR|SRT|CN|CRN|RET|SALES ?RETURN|CREDIT ?NOTE|RETURN)$/i;

const labelledTotal = (cells) => cells.some((c) => /^grand total\b/i.test(String(c ?? '').trim()));
const isTotalRow = (cells) => cells.some((c) => /^(grand |sub |page |bill |party )?total\b/i.test(String(c ?? '').trim()));

/**
 * Turns raw spreadsheet rows into clean records plus a list of rows that can't be used, each with its Excel row number.
 * Blank bill number, date, shop or doctor cells take the value from the row above, as in grouped sheets.
 * For bills, `total` is the sheet's own total and `read` what its usable rows add up to, so the two can be compared.
 */
export function readRows(kind, rows, map, headerRow) {
  const { fields } = KINDS[kind];
  const records = [];
  const problems = [];
  const last = {};
  const col = (key) => fields.findIndex((f) => f.key === key);
  const isBlank = (v) => v == null || String(v).trim() === '';
  const moneyOf = (cells) => { for (const k of ['amount', 'taxable']) { const n = parseNumber(cells[col(k)]); if (n != null && !Number.isNaN(n)) return n; } return null; };
  const totals = [];
  let read = 0;
  for (let i = headerRow + 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const cells = fields.map((f) => (map[f.key] === undefined || map[f.key] === '' ? null : row[map[f.key]]));
    if (cells.every((c) => c == null || String(c).trim() === '')) continue;
    const itemIsBlank = kind === 'bills' && isBlank(cells[col('medicine')]);
    const isTotal = isTotalRow(itemIsBlank ? row : cells.slice(0, 5));
    // The billing software leaves its total row without a label: an amount with no bill, shop or medicine beside it.
    const bareTotal = itemIsBlank && isBlank(cells[col('bill_no')]) && isBlank(cells[col('shop')]) && moneyOf(cells) != null;
    if (kind === 'bills' && (isTotal || bareTotal) && moneyOf(cells) != null) totals.push({ value: moneyOf(cells), grand: labelledTotal(row) });
    if (isTotal || bareTotal) continue;

    const rec = { row: i + 1 };
    const errors = [];
    fields.forEach((f, n) => {
      let raw = cells[n];
      if (typeof raw === 'string') raw = raw.trim();
      const blank = raw == null || raw === '';
      if (blank) { rec[f.key] = f.carry && last[f.key] !== undefined ? last[f.key] : null; return; }
      if (f.type === 'number') {
        const value = parseNumber(raw);
        if (Number.isNaN(value)) { errors.push(`${f.label} "${raw}" is not a number`); rec[f.key] = null; } else rec[f.key] = value;
      } else if (f.type === 'date') {
        rec[f.key] = parseDate(raw);
        if (!rec[f.key]) errors.push(`${f.label} "${raw}" is not a date`);
      } else if (f.type === 'name') rec[f.key] = cleanName(f.key === 'doctor' || (kind === 'doctors' && f.key === 'name') ? firstField(raw) : raw);
      else rec[f.key] = String(raw).replace(/\s+/g, ' ').trim();
    });
    // A new bill number starts a new bill, so its shop and date must not leak in from the bill above.
    if (kind === 'bills' && rec.bill_no !== last.bill_no) {
      for (const key of ['shop', 'shop_code', 'city', 'area', 'bill_date']) {
        if (isBlank(cells[col(key)])) { rec[key] = null; delete last[key]; } // nor into this bill's later lines
      }
    }
    // A heading row for a bill (number, date, shop) with its medicines on the rows below.
    if (kind === 'bills' && !rec.medicine && !errors.length && (rec.bill_no || rec.shop)) {
      for (const f of fields) if (f.carry) last[f.key] = rec[f.key] ?? undefined;
      continue;
    }
    for (const f of fields) if (f.required && (rec[f.key] == null || rec[f.key] === '') && !errors.some((e) => e.startsWith(f.label))) errors.push(`${f.label} is missing`);
    if (kind === 'bills' && !errors.length) {
      if (rec.qty === 0) errors.push('Qty is zero');
      // Left blank when the sheet has neither amount nor rate; the medicine's own rate is used on saving.
      // The sheet's own figures come first: its amount, else its taxable value, else quantity × rate.
      if (rec.amount != null) rec.amount = round2(rec.amount);
      else if (rec.taxable != null) rec.amount = round2(rec.taxable);
      else if (rec.net_rate != null) rec.amount = round2(rec.qty * rec.net_rate);
      else rec.amount = rec.rate != null ? lineAmount(rec) : null;
    }
    if (kind === 'assignments' && !errors.length && !rec.medicine && !rec.shop) errors.push('Needs a medicine or a shop');
    for (const f of fields) if (f.carry && rec[f.key] != null) last[f.key] = rec[f.key];
    if (kind === 'bills' && !errors.length) {
      read += rec.amount ?? 0;
      // Some exports have no type column and show a return only by its minus amount, with the quantity still positive.
      const typed = rec.bill_type && RETURN_TYPES.test(rec.bill_type);
      if (typed || (rec.qty > 0 && rec.amount < 0)) {
        // A return can share its number with a sale, so it gets its type in front. Its quantity and amount count against sales.
        rec.bill_no = `${typed ? rec.bill_type : 'SR'}-${rec.bill_no}`;
        for (const k of ['qty', 'taxable', 'amount']) if (rec[k] != null) rec[k] = -Math.abs(rec[k]);
      }
      if (rec.net_rate != null) rec.net_rate = Math.abs(rec.net_rate);
    }
    if (errors.length) problems.push({ row: i + 1, message: errors.join('; ') });
    else records.push(rec);
  }
  // Party or page subtotals alone can't be compared with the whole sheet.
  const total = totals.filter((t) => t.grand).at(-1) ?? (totals.length === 1 ? totals[0] : null);
  return { records, problems, total: total?.value ?? null, read: round2(read) };
}

/** Joins repeated names into one record; later rows fill in gaps. */
export function dedupe(records) {
  const seen = new Map();
  for (const r of records) {
    const key = nameKey(r.name);
    const prev = seen.get(key);
    if (!prev) seen.set(key, { ...r });
    else for (const [k, v] of Object.entries(r)) if (k !== 'row' && (prev[k] == null || prev[k] === '') && v != null) prev[k] = v;
  }
  return [...seen.values()];
}
