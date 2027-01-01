import { round2 } from '../shared/text.js';
import { today } from './db.js';

/** SQL condition for a date range on a column. Either end may be open. */
export function within({ from, to }, column = 'b.bill_date') {
  const sql = [], args = [];
  if (from) { sql.push(`${column} >= ?`); args.push(from); }
  if (to) { sql.push(`${column} <= ?`); args.push(to); }
  return { sql: sql.length ? ` AND ${sql.join(' AND ')}` : '', args };
}

/** The filters a list or report can be narrowed by, besides its dates. "-" as a city or area means "none written". */
export const FILTERS = ['shop', 'city', 'area', 'medicine', 'company', 'scheme', 'type'];
export const COMPANY = "COALESCE(NULLIF(TRIM(company),''), 'Company ' || company_code)";

/**
 * SQL conditions for dates plus filters, over bills `b` and bill lines `l`.
 * With `wholeBills`, a medicine, scheme or return filter picks the bills that contain such a line, and the bill's other lines stay.
 */
export function narrowed(f, { wholeBills = false } = {}) {
  const dates = within(f);
  const sql = [], args = [...dates.args], line = [], lineArgs = [];
  if (f.shop) { sql.push('b.shop_id = ?'); args.push(f.shop); }
  for (const key of ['city', 'area']) if (f[key]) {
    sql.push(`b.shop_id IN (SELECT id FROM shops WHERE ${f[key] === '-' ? `COALESCE(TRIM(${key}),'') = ''` : `UPPER(TRIM(${key})) = UPPER(?)`})`);
    if (f[key] !== '-') args.push(f[key]);
  }
  if (f.medicine) { line.push('l.medicine_id = ?'); lineArgs.push(f.medicine); }
  if (f.company) { line.push(`l.medicine_id IN (SELECT id FROM medicines WHERE ${COMPANY} = ?)`); lineArgs.push(f.company); }
  if (f.scheme) { line.push(f.scheme === '-' ? "COALESCE(l.scheme,'') = ''" : 'l.scheme = ?'); if (f.scheme !== '-') lineArgs.push(f.scheme); }
  if (f.type) line.push(f.type === 'returns' ? 'l.qty < 0' : 'l.qty > 0');
  if (line.length) { sql.push(wholeBills ? `b.id IN (SELECT l.bill_id FROM bill_lines l WHERE ${line.join(' AND ')})` : line.join(' AND ')); args.push(...lineArgs); }
  return { sql: dates.sql + (sql.length ? ` AND ${sql.join(' AND ')}` : ''), args };
}

/** How many calendar months a period covers so far; used to scale monthly targets. */
export async function monthsIn(db, { from, to }) {
  const first = (await db.get('SELECT MIN(bill_date) d FROM bills'))?.d;
  return (since) => {
    const start = [from, first, since].filter(Boolean).sort().at(-1);
    if (!start) return 1;
    const end = to && to < today() ? to : today();
    const n = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
    return Math.max(1, n(end) - n(start) + 1);
  };
}

const CREDITS = 'credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id';
const LINES = 'bill_lines l JOIN bills b ON b.id=l.bill_id';
const t = (key, label, type = 'text', link) => ({ key, label, type, link });

const REASONS = {
  several_doctors: 'More than one doctor fits', medicine_not_assigned: 'Medicine not assigned to any doctor',
  shop_not_linked: 'Shop not linked to any doctor', no_doctor_in_common: 'No doctor has both this medicine and this shop',
};

export const REPORTS = {
  months: {
    title: 'Month by month', about: 'Each month’s total sales, how much was traced to a doctor, and how much still needs input.',
    columns: [t('name', 'Month'), t('bills', 'Bills', 'number'), t('amount', 'Total sales', 'money'), t('traced', 'Traced to doctors', 'money'), t('review', 'Needs decision', 'money'), t('none', 'No doctor yet', 'money'), t('counter', 'Counter sales', 'money'), t('share', 'Traced %', 'percent')],
    totals: ['bills', 'amount', 'traced', 'review', 'none', 'counter'],
    run: async (db, p) => (await db.all(`SELECT SUBSTR(b.bill_date,1,7) month, COUNT(DISTINCT b.id) bills, SUM(l.amount) amount,
        SUM(CASE WHEN l.status='matched' THEN l.amount ELSE 0 END) traced, SUM(CASE WHEN l.status='review' THEN l.amount ELSE 0 END) review,
        SUM(CASE WHEN l.status='none' THEN l.amount ELSE 0 END) "none", SUM(CASE WHEN l.status='counter' THEN l.amount ELSE 0 END) counter
      FROM ${LINES} WHERE 1=1${p.sql} GROUP BY 1 ORDER BY 1 DESC`, p.args))
      .map((r) => ({ ...r, name: new Date(`${r.month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }), share: r.amount ? round2((r.traced / r.amount) * 100) : null })),
  },
  doctors: {
    title: 'Doctor-wise sales', about: 'What each doctor’s assigned medicines sold.',
    columns: [t('name', 'Doctor', 'text', 'doctors'), t('area', 'Area'), t('rep', 'Rep'), t('medicines', 'Medicines sold', 'number'), t('shops', 'Shops', 'number'), t('bills', 'Bills', 'number'), t('qty', 'Qty', 'number'), t('amount', 'Amount', 'money')],
    run: (db, p) => db.all(`SELECT d.id, d.name, d.area, r.name rep, COUNT(DISTINCT l.medicine_id) medicines, COUNT(DISTINCT b.shop_id) shops, COUNT(DISTINCT b.id) bills, SUM(c.qty) qty, SUM(c.amount) amount
      FROM ${CREDITS} JOIN doctors d ON d.id=c.doctor_id LEFT JOIN reps r ON r.id=d.rep_id WHERE 1=1${p.sql} GROUP BY d.id ORDER BY amount DESC`, p.args),
  },
  trail: {
    title: 'Doctor, medicine and shop', about: 'The full trail: which doctor’s medicine sold from which shop.',
    columns: [t('name', 'Doctor', 'text', 'doctors'), t('medicine', 'Medicine'), t('shop', 'Shop'), t('bills', 'Bills', 'number'), t('qty', 'Qty', 'number'), t('amount', 'Amount', 'money'), t('last', 'Last bill', 'date')],
    run: (db, p) => db.all(`SELECT d.id, d.name, m.name medicine, s.name shop, COUNT(DISTINCT b.id) bills, SUM(c.qty) qty, SUM(c.amount) amount, MAX(b.bill_date) last
      FROM ${CREDITS} JOIN doctors d ON d.id=c.doctor_id JOIN medicines m ON m.id=l.medicine_id JOIN shops s ON s.id=b.shop_id WHERE 1=1${p.sql} GROUP BY d.id, m.id, s.id ORDER BY d.name, amount DESC`, p.args),
  },
  targets: {
    title: 'Assigned against sold', about: 'Every current assignment, including the ones with no sale yet.',
    columns: [t('name', 'Doctor', 'text', 'doctors'), t('medicine', 'Medicine'), t('target', 'Target for period', 'number'), t('qty', 'Sold', 'number'), t('done', 'Of target', 'percent'), t('amount', 'Amount', 'money'), t('last', 'Last bill', 'date')],
    totals: ['qty', 'amount'],
    run: async (db, p, range) => {
      const months = await monthsIn(db, range);
      const rows = await db.all(`SELECT d.id, d.name, m.name medicine, a.target_qty, a.start_date, COALESCE(x.qty,0) qty, COALESCE(x.amount,0) amount, x.last
        FROM doctor_medicines a JOIN doctors d ON d.id=a.doctor_id JOIN medicines m ON m.id=a.medicine_id
        LEFT JOIN (SELECT c.doctor_id, l.medicine_id, SUM(c.qty) qty, SUM(c.amount) amount, MAX(b.bill_date) last FROM ${CREDITS} WHERE 1=1${p.sql} GROUP BY 1,2) x
          ON x.doctor_id=a.doctor_id AND x.medicine_id=a.medicine_id
        WHERE a.end_date IS NULL AND d.active=1 ORDER BY qty ASC, d.name, m.name`, p.args);
      return rows.map(({ target_qty, start_date, ...r }) => { const target = target_qty ? target_qty * months(start_date) : null; return { ...r, target, done: target ? round2((r.qty / target) * 100) : null }; });
    },
  },
  medicines: {
    title: 'Medicine-wise sales', about: 'Everything billed, and how much of it is traced to doctors.',
    columns: [t('name', 'Medicine', 'text', 'medicines'), t('company', 'Company'), t('bills', 'Bills', 'number'), t('qty', 'Qty', 'number'), t('free', 'Free', 'number'), t('amount', 'Amount', 'money'), t('credited', 'Traced to doctors', 'money')],
    run: (db, p) => db.all(`SELECT m.id, m.name, m.company, COUNT(DISTINCT b.id) bills, SUM(l.qty) qty, SUM(l.free) free, SUM(l.amount) amount, SUM(CASE WHEN l.status='matched' THEN l.amount ELSE 0 END) credited
      FROM ${LINES} JOIN medicines m ON m.id=l.medicine_id WHERE 1=1${p.sql} GROUP BY m.id ORDER BY amount DESC`, p.args),
  },
  shops: {
    title: 'Shop-wise sales', about: 'What each shop was billed, and what it still owes as of today.',
    columns: [t('name', 'Shop', 'text', 'shops'), t('code', 'Code'), t('area', 'Area'), t('city', 'City'), t('bills', 'Bills', 'number'), t('amount', 'Billed', 'money'), t('returns', 'Returns in it', 'money'), t('credited', 'Traced to doctors', 'money'), t('outstanding', 'Owes today', 'money')],
    run: (db, p) => db.all(`SELECT s.id, s.name, s.code, s.area, s.city, COUNT(DISTINCT b.id) bills, SUM(l.amount) amount, SUM(CASE WHEN l.qty<0 THEN l.amount ELSE 0 END) returns, SUM(CASE WHEN l.status='matched' THEN l.amount ELSE 0 END) credited, ${OUTSTANDING} outstanding
      FROM ${LINES} JOIN shops s ON s.id=b.shop_id WHERE 1=1${p.sql} GROUP BY s.id ORDER BY amount DESC`, p.args),
  },
  reps: {
    title: 'Rep-wise sales', about: 'Sales traced to each rep’s doctors, with the incentive set on each medicine.',
    columns: [t('name', 'Rep', 'text', 'reps'), t('doctors', 'Doctors with sales', 'number'), t('qty', 'Qty', 'number'), t('amount', 'Amount', 'money'), t('incentive', 'Incentive', 'money')],
    run: (db, p) => db.all(`SELECT r.id, r.name, COUNT(DISTINCT d.id) doctors, SUM(c.qty) qty, SUM(c.amount) amount, SUM(c.amount*m.rep_pct/100) incentive
      FROM ${CREDITS} JOIN doctors d ON d.id=c.doctor_id JOIN reps r ON r.id=d.rep_id JOIN medicines m ON m.id=l.medicine_id WHERE 1=1${p.sql} GROUP BY r.id ORDER BY amount DESC`, p.args),
  },
  areas: {
    title: 'Area-wise sales', about: 'Grouped by the area written on each shop.',
    columns: [t('name', 'Area'), t('city', 'City'), t('shops', 'Shops billed', 'number'), t('bills', 'Bills', 'number'), t('amount', 'Billed', 'money'), t('credited', 'Traced to doctors', 'money')],
    run: (db, p) => db.all(`SELECT COALESCE(NULLIF(TRIM(s.area),''),'No area') name, COALESCE(NULLIF(TRIM(s.city),''),'No city') city, COUNT(DISTINCT s.id) shops, COUNT(DISTINCT b.id) bills, SUM(l.amount) amount, SUM(CASE WHEN l.status='matched' THEN l.amount ELSE 0 END) credited
      FROM ${LINES} JOIN shops s ON s.id=b.shop_id WHERE 1=1${p.sql} GROUP BY UPPER(COALESCE(NULLIF(TRIM(s.area),''),'No area')), UPPER(COALESCE(NULLIF(TRIM(s.city),''),'No city')) ORDER BY amount DESC`, p.args),
  },
  cities: {
    title: 'City-wise sales', about: 'Grouped by the city written on each shop.',
    columns: [t('name', 'City'), t('areas', 'Areas', 'number'), t('shops', 'Shops billed', 'number'), t('bills', 'Bills', 'number'), t('amount', 'Billed', 'money'), t('credited', 'Traced to doctors', 'money')],
    run: (db, p) => db.all(`SELECT COALESCE(NULLIF(TRIM(s.city),''),'No city') name, COUNT(DISTINCT NULLIF(UPPER(TRIM(s.area)),'')) areas, COUNT(DISTINCT s.id) shops, COUNT(DISTINCT b.id) bills, SUM(l.amount) amount, SUM(CASE WHEN l.status='matched' THEN l.amount ELSE 0 END) credited
      FROM ${LINES} JOIN shops s ON s.id=b.shop_id WHERE 1=1${p.sql} GROUP BY UPPER(COALESCE(NULLIF(TRIM(s.city),''),'No city')) ORDER BY amount DESC`, p.args),
  },
  schemes: {
    title: 'Scheme-wise sales', about: 'How much was sold on each scheme, such as 9+1 or 5+1, and the average discount given on top.',
    columns: [t('name', 'Scheme'), t('medicines', 'Medicines', 'number'), t('shops', 'Shops', 'number'), t('bills', 'Bills', 'number'), t('qty', 'Qty', 'number'), t('discount', 'Average discount', 'percent'), t('amount', 'Billed', 'money')],
    run: (db, p) => db.all(`SELECT COALESCE(NULLIF(l.scheme,''),'No scheme') name, COUNT(DISTINCT l.medicine_id) medicines, COUNT(DISTINCT b.shop_id) shops, COUNT(DISTINCT b.id) bills, SUM(l.qty) qty, AVG(l.discount_pct) discount, SUM(l.amount) amount
      FROM ${LINES} WHERE 1=1${p.sql} GROUP BY 1 ORDER BY amount DESC`, p.args),
  },
  lines: {
    title: 'All bill lines', about: 'Every medicine on every bill, with its doctor.',
    columns: [t('bill_date', 'Date', 'date'), t('bill_no', 'Bill no'), t('shop', 'Shop'), t('area', 'Area'), t('city', 'City'), t('medicine', 'Medicine'), t('batch', 'Batch'), t('expiry', 'Expiry'), t('qty', 'Qty', 'number'), t('free', 'Free', 'number'), t('scheme', 'Scheme'), t('rate', 'Rate', 'money'), t('discount_pct', 'Discount', 'percent'), t('net_rate', 'Net rate', 'money'), t('amount', 'Amount', 'money'), t('doctor', 'Doctor'), t('outcome', 'Result')],
    totals: ['qty', 'free', 'amount'],
    run: async (db, p) => (await db.all(`SELECT b.bill_date, b.bill_no, s.name shop, s.area, s.city, m.name medicine, l.batch, l.expiry, l.qty, l.free, l.scheme, l.rate, l.discount_pct, l.net_rate, l.amount, l.status, l.reason,
        (SELECT GROUP_CONCAT(d.name || CASE WHEN c.qty<>l.qty THEN ' (' || (c.qty*1.0) || ')' ELSE '' END, ', ') FROM credits c JOIN doctors d ON d.id=c.doctor_id WHERE c.line_id=l.id) doctor
      FROM ${LINES} JOIN shops s ON s.id=b.shop_id JOIN medicines m ON m.id=l.medicine_id WHERE 1=1${p.sql} ORDER BY b.bill_date DESC, b.bill_no, l.pos`, p.args))
      .map((r) => ({ ...r, outcome: r.status === 'matched' ? 'Traced' : r.status === 'counter' ? 'Counter sale' : REASONS[r.reason] ?? 'No doctor' })),
  },
};

/** What a shop owes today: opening balance plus all bills, less all money received. */
export const OUTSTANDING = `(s.opening_balance + COALESCE((SELECT SUM(total) FROM bills x WHERE x.shop_id=s.id),0)
  - COALESCE((SELECT SUM(CASE direction WHEN 'in' THEN amount ELSE -amount END) FROM payments y WHERE y.shop_id=s.id),0))`;

const ADDABLE = new Set(['qty', 'free', 'amount', 'credited', 'returns', 'outstanding', 'incentive']);

export async function runReport(db, name, range) {
  const def = Object.hasOwn(REPORTS, name) ? REPORTS[name] : null;
  if (!def) return null;
  const rows = (await def.run(db, narrowed(range), range)).map((r) => {
    for (const c of def.columns) if (typeof r[c.key] === 'number') r[c.key] = round2(r[c.key]);
    return r;
  });
  const keys = def.totals ?? def.columns.map((c) => c.key).filter((k) => ADDABLE.has(k));
  const totals = Object.fromEntries(keys.map((k) => [k, round2(rows.reduce((s, r) => s + (r[k] ?? 0), 0))]));
  return { title: def.title, about: def.about, columns: def.columns, rows, totals };
}
