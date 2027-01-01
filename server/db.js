import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','staff')), created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reps (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, phone TEXT, area TEXT, notes TEXT,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS doctors (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, speciality TEXT, area TEXT, phone TEXT,
    rep_id TEXT REFERENCES reps(id) ON DELETE SET NULL, notes TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS shops (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, area TEXT, contact TEXT, phone TEXT, gstin TEXT,
    opening_balance REAL NOT NULL DEFAULT 0, notes TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS medicines (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, company TEXT, category TEXT,
    mrp REAL, rate REAL, cost REAL, gst_pct REAL NOT NULL DEFAULT 5, rep_pct REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
  // Which medicines a doctor has been assigned, and which shops their patients buy from.
  // A null start means "from the beginning"; an end date stops the link without erasing history.
  `CREATE TABLE IF NOT EXISTS doctor_medicines (
    doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE, medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    target_qty REAL, start_date TEXT, end_date TEXT, PRIMARY KEY (doctor_id, medicine_id))`,
  `CREATE TABLE IF NOT EXISTS doctor_shops (
    doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE, shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    start_date TEXT, end_date TEXT, PRIMARY KEY (doctor_id, shop_id))`,
  // "This medicine at this shop always belongs to this doctor": settles a tie between several doctors.
  `CREATE TABLE IF NOT EXISTS tie_rules (
    shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE, medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE, PRIMARY KEY (shop_id, medicine_id))`,
  // "This medicine at this shop is always shared like this": the percentages for one shop and medicine make 100.
  `CREATE TABLE IF NOT EXISTS split_rules (
    shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE, medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE, pct REAL NOT NULL, PRIMARY KEY (shop_id, medicine_id, doctor_id))`,
  // Names a person took off, or put on, the suggestions for one medicine at one shop.
  `CREATE TABLE IF NOT EXISTS suggestion_edits (
    shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE, medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('added','removed')),
    PRIMARY KEY (shop_id, medicine_id, doctor_id))`,
  // Who sold what where, from older sheets that are not kept as bills. Only used to rank suggestions; never counted as sales.
  `CREATE TABLE IF NOT EXISTS past_sales (
    shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE, medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    doctor_id TEXT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE, qty REAL NOT NULL, PRIMARY KEY (shop_id, medicine_id, doctor_id))`,
  `CREATE TABLE IF NOT EXISTS imports (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, filename TEXT, added INTEGER NOT NULL, updated INTEGER NOT NULL, skipped INTEGER NOT NULL,
    user_name TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bills (
    id TEXT PRIMARY KEY, bill_no TEXT NOT NULL, bill_date TEXT NOT NULL, shop_id TEXT NOT NULL REFERENCES shops(id),
    total REAL NOT NULL DEFAULT 0, notes TEXT, import_id TEXT REFERENCES imports(id) ON DELETE SET NULL, created_at TEXT NOT NULL,
    UNIQUE (bill_no, shop_id))`,
  `CREATE TABLE IF NOT EXISTS bill_lines (
    id TEXT PRIMARY KEY, bill_id TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE, medicine_id TEXT NOT NULL REFERENCES medicines(id),
    pos INTEGER NOT NULL DEFAULT 0, batch TEXT, expiry TEXT, qty REAL NOT NULL, free REAL NOT NULL DEFAULT 0, mrp REAL, rate REAL,
    discount_pct REAL NOT NULL DEFAULT 0, gst_pct REAL NOT NULL DEFAULT 0, amount REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'none' CHECK (status IN ('matched','review','none','counter')),
    reason TEXT, locked INTEGER NOT NULL DEFAULT 0)`,
  // Who gets credit for a bill line. Usually one doctor; several when a quantity has been split.
  `CREATE TABLE IF NOT EXISTS credits (
    line_id TEXT NOT NULL REFERENCES bill_lines(id) ON DELETE CASCADE, doctor_id TEXT NOT NULL REFERENCES doctors(id),
    qty REAL NOT NULL, amount REAL NOT NULL, source TEXT NOT NULL CHECK (source IN ('auto','rule','bill','manual')),
    PRIMARY KEY (line_id, doctor_id))`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY, pay_date TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')),
    shop_id TEXT REFERENCES shops(id), rep_id TEXT REFERENCES reps(id), amount REAL NOT NULL, mode TEXT, category TEXT,
    ref TEXT, note TEXT, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ix_bills_date ON bills(bill_date)`,
  `CREATE INDEX IF NOT EXISTS ix_bills_shop ON bills(shop_id)`,
  `CREATE INDEX IF NOT EXISTS ix_lines_bill ON bill_lines(bill_id)`,
  `CREATE INDEX IF NOT EXISTS ix_lines_med ON bill_lines(medicine_id)`,
  `CREATE INDEX IF NOT EXISTS ix_lines_status ON bill_lines(status)`,
  `CREATE INDEX IF NOT EXISTS ix_credits_doc ON credits(doctor_id)`,
  `CREATE INDEX IF NOT EXISTS ix_pay_shop ON payments(shop_id)`,
];

/**
 * Opens a local file (file:…) or a hosted libSQL / Turso database (libsql://…).
 * Hosted Turso leaves foreign keys off, so the app never relies on them: every delete removes its own child rows.
 */
export async function openDb(url, authToken) {
  if (!url) throw new HttpError(503, 'The database isn’t connected yet. Add a Turso database to this project, then deploy again.');
  const local = url.startsWith('file:');
  if (local) mkdirSync(dirname(url.slice(5)), { recursive: true });
  const { createClient } = local ? await import('@libsql/client') : await import('@libsql/client/web');
  const client = createClient({ url, authToken, intMode: 'number' });
  if (local && process.env.RXTRAIL_FOREIGN_KEYS === 'off') await client.execute('PRAGMA foreign_keys = OFF');
  await client.batch(SCHEMA, 'write');
  // Columns added after the first version. ALTER TABLE has no IF NOT EXISTS, so check first.
  for (const [table, columns] of Object.entries({
    shops: [['code', 'TEXT', true], ['city', 'TEXT']], medicines: [['code', 'TEXT', true], ['company_code', 'TEXT']], doctors: [['code', 'TEXT', true]],
    bill_lines: [['scheme', 'TEXT'], ['net_rate', 'REAL'], ['checked', 'TEXT']],
  })) {
    const have = (await client.execute(`PRAGMA table_info(${table})`)).rows.map((r) => r.name);
    const stmts = columns.filter(([name]) => !have.includes(name)).flatMap(([name, type, indexed]) => [
      `ALTER TABLE ${table} ADD COLUMN ${name} ${type}`, ...(indexed ? [`CREATE INDEX IF NOT EXISTS ix_${table}_${name} ON ${table}(${name})`] : []),
    ]);
    if (stmts.length) await client.batch(stmts, 'write');
  }
  const plain = (r) => r.rows.map((row) => Object.fromEntries(r.columns.map((c) => [c, row[c]])));
  return {
    all: async (sql, args = []) => plain(await client.execute({ sql, args })),
    get: async (sql, args = []) => plain(await client.execute({ sql, args }))[0],
    run: (sql, args = []) => client.execute({ sql, args }),
    /** Runs every statement or none of them. */
    batch: async (stmts) => { if (stmts.length) await client.batch(stmts, 'write'); },
    close: () => client.close(),
  };
}

/** Connects on first use, so a serverless function can start without waiting. A failed connection is retried next time. */
export function lazyDb(url, authToken) {
  let ready = null;
  const use = (fn) => async (...args) => {
    ready ??= openDb(url, authToken).catch((e) => { ready = null; throw e; });
    return (await ready)[fn](...args);
  };
  return { all: use('all'), get: use('get'), run: use('run'), batch: use('batch'), close: use('close') };
}

/** Statements that delete bills and everything hanging off them. `where` is our own SQL about alias b. */
export const deleteBills = (where, args = []) => [
  { sql: `DELETE FROM credits WHERE line_id IN (SELECT l.id FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE ${where})`, args },
  { sql: `DELETE FROM bill_lines WHERE bill_id IN (SELECT b.id FROM bills b WHERE ${where})`, args },
  { sql: `DELETE FROM bills WHERE id IN (SELECT b.id FROM bills b WHERE ${where})`, args },
];

/** Statements that forget every saved split naming this doctor (a split short of one doctor no longer makes 100). `col` narrows it to one shop or medicine. */
export const dropSplits = (doctorId, col, id) => ({
  sql: `DELETE FROM split_rules WHERE ${col ? `${col}=?2 AND ` : ''}EXISTS (SELECT 1 FROM split_rules x WHERE x.shop_id=split_rules.shop_id AND x.medicine_id=split_rules.medicine_id AND x.doctor_id=?1)`,
  args: col ? [doctorId, id] : [doctorId],
});

export const newId = (prefix) => `${prefix}_${randomBytes(9).toString('hex')}`;
export const now = () => new Date().toISOString();
/** Today's date in India, whatever timezone the server runs in. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (message) => new HttpError(400, message);

/** Builds an INSERT from a plain object. Column names always come from our own code, never from a request. */
export function insert(table, row) {
  const cols = Object.keys(row);
  return { sql: `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, args: cols.map((c) => row[c] ?? null) };
}
export function update(table, id, row) {
  const cols = Object.keys(row);
  return { sql: `UPDATE ${table} SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`, args: [...cols.map((c) => row[c] ?? null), id] };
}
