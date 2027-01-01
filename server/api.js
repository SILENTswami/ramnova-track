import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { KINDS } from '../shared/sheets.js';
import { address, cleanName, editedAmount, nameKey, round2, samePrice } from '../shared/text.js';
import { activeOn, answerKey, splitByPercent, splitLine, verdict } from '../shared/match.js';
import { HttpError, bad, deleteBills, insert, newId, now, today, update, dropSplits } from './db.js';
import { COOKIE, DEMO_COOKIE, checkPassword, createUser, currentUser, hashPassword, login, logout, startSession } from './auth.js';
import { rematch } from './rematch.js';
import { runImport } from './importer.js';
import { COMPANY, FILTERS, OUTSTANDING, REPORTS, monthsIn, narrowed, runReport, within } from './reports.js';
import { template, workbook } from './excel.js';
import { loadSample } from './sample.js';

const sameText = (a, b) => { const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest(); return timingSafeEqual(x, y); };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const isDate = (v) => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

/* ---------- checking input ---------- */
const read = {
  text: (v, label) => { v = v == null ? '' : String(v).trim(); if (v.length > 2000) throw bad(`${label} is too long.`); return v || null; },
  name: (v, label) => { v = cleanName(v); if (!nameKey(v)) throw bad(`Enter a ${label.toLowerCase()}.`); if (v.length > 200) throw bad(`${label} is too long.`); return v; },
  number: (v, label) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isFinite(n)) throw bad(`${label} must be a number.`); return n; },
  positive: (v, label) => { const n = read.number(v, label); if (n != null && n < 0) throw bad(`${label} can’t be below zero.`); return n; },
  percent: (v, label) => { const n = read.positive(v, label) ?? 0; if (n > 100) throw bad(`${label} can’t be above 100.`); return n; },
  bool: (v) => (v === false || v === 0 || v === '0' ? 0 : 1),
  date: (v, label) => { if (v == null || v === '') return null; if (!isDate(v)) throw bad(`${label} is not a valid date.`); return v; },
};
const ENTITIES = {
  doctors: { one: 'doctor', prefix: 'doc', fields: { name: ['name', 'Doctor name'], code: ['text', 'Code'], speciality: ['text', 'Speciality'], area: ['text', 'Area'], phone: ['text', 'Phone'], rep_id: ['text', 'Rep'], notes: ['text', 'Notes'], active: ['bool'] } },
  shops: { one: 'shop', prefix: 'shp', fields: { name: ['name', 'Shop name'], code: ['text', 'Code'], city: ['text', 'City'], area: ['text', 'Area'], contact: ['text', 'Contact person'], phone: ['text', 'Phone'], gstin: ['text', 'GSTIN'], opening_balance: ['number', 'Opening balance'], notes: ['text', 'Notes'], active: ['bool'] } },
  medicines: { one: 'medicine', prefix: 'med', fields: { name: ['name', 'Medicine name'], code: ['text', 'Code'], company: ['text', 'Company'], category: ['text', 'Category'], mrp: ['positive', 'MRP'], rate: ['positive', 'Rate'], cost: ['positive', 'Cost'], gst_pct: ['percent', 'GST %'], rep_pct: ['percent', 'Rep incentive %'], active: ['bool'] } },
  reps: { one: 'rep', prefix: 'rep', fields: { name: ['name', 'Rep name'], phone: ['text', 'Phone'], area: ['text', 'Area'], notes: ['text', 'Notes'], active: ['bool'] } },
};
/** Keeps only known fields, cleaned. On edits, only the fields that were sent. */
function readEntity(kind, body, partial) {
  const row = {};
  for (const [key, [type, label]] of Object.entries(ENTITIES[kind].fields)) {
    if (partial && !(key in body)) continue;
    row[key] = read[type](body[key], label);
  }
  if ('name' in row) row.name_key = nameKey(row.name);
  if ('opening_balance' in row) row.opening_balance ??= 0;
  return row;
}

/**
 * The API over one database. `demo: true` makes the demo flavour: its own sign-in cookie, a ready-made demo
 * account full of sample data, and no password or people settings. The real flavour never holds sample data.
 */
/** Who sold which medicine at which shop, as older sheets or the bills themselves say. Answers given in the app are left out. */
const KNOWN_SALES = `SELECT x.shop_id, x.medicine_id, x.doctor_id id, d.name, SUM(x.qty) qty FROM (
    SELECT b.shop_id, l.medicine_id, c.doctor_id, c.qty FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id WHERE c.source='bill'
    UNION ALL SELECT shop_id, medicine_id, doctor_id, qty FROM past_sales) x JOIN doctors d ON d.id=x.doctor_id GROUP BY 1, 2, 3 HAVING SUM(x.qty) > 0 ORDER BY qty DESC`;

export function createApi(db, { setupCode, demo = false, demoAvailable = false } = {}) {
  const cookie = demo ? DEMO_COOKIE : COOKIE;
  const api = new Hono();

  api.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    if (err instanceof SyntaxError) return c.json({ error: 'That request couldn’t be read.' }, 400);
    console.error(err);
    return c.json({ error: 'Something went wrong on the server. Nothing was saved.' }, 500);
  });
  api.notFound((c) => c.json({ error: 'Not found.' }, 404));
  // Refuse changes sent from another website using this browser's sign-in.
  api.use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const origin = c.req.header('origin');
    if (c.req.method !== 'GET' && origin && new URL(origin).host !== c.req.header('host')) throw new HttpError(403, 'That request came from another website.');
    await next();
  });

  const setting = async (key) => (await db.get('SELECT value FROM settings WHERE key=?', [key]))?.value ?? null;
  const saveSetting = (key, value) => ({ sql: 'INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value', args: [key, value] });
  const isNew = async () => !(await db.get('SELECT 1 x FROM users LIMIT 1'));

  /* ---------- signing in ---------- */
  api.get('/me', async (c) => {
    const user = await currentUser(db, c, cookie);
    if (!user) {
      if (demo) return c.json({ user: null, demo: true });
      const firstRun = await isNew();
      return c.json({ user: null, firstRun, needsCode: firstRun && !!setupCode, demoAvailable });
    }
    const { token_hash, ...safe } = user;
    return c.json({ user: safe, business: await setting('business'), demo, today: today() });
  });
  api.post('/setup', async (c) => {
    if (demo) throw new HttpError(404, 'Not found.');
    if (!(await isNew())) throw new HttpError(409, 'This is already set up. Sign in instead.');
    const body = await c.req.json();
    if (setupCode && !sameText(String(body.code ?? '').trim(), setupCode)) throw new HttpError(403, 'That setup code isn’t right.');
    const business = read.text(body.business, 'Business name');
    const user = await createUser(db, body, 'owner');
    await db.batch([saveSetting('business', business ?? 'My business')]);
    await startSession(db, c, user, cookie);
    return c.json({ ok: true });
  });
  api.post('/login', async (c) => { if (demo) throw new HttpError(404, 'Not found.'); await login(db, c, await c.req.json(), cookie); return c.json({ ok: true }); });
  api.post('/logout', async (c) => { await logout(db, c, cookie); return c.json({ ok: true }); });

  /* ---------- the demo: its own database, opened with one click ---------- */
  const TABLES = ['credits', 'bill_lines', 'bills', 'payments', 'tie_rules', 'split_rules', 'suggestion_edits', 'past_sales', 'doctor_medicines', 'doctor_shops', 'doctors', 'shops', 'medicines', 'reps', 'imports', 'sessions', 'users', 'settings'];
  /** Makes sure the demo database has its account and sample data, and returns the account. */
  async function demoUser() {
    const found = await db.get("SELECT * FROM users WHERE email='demo@ramnova.invalid'");
    if (found) return found;
    try {
      const user = { id: newId('usr'), name: 'Demo', email: 'demo@ramnova.invalid', pass_hash: await hashPassword(randomBytes(24).toString('hex')), role: 'owner', created_at: now() };
      await db.batch([insert('users', user), saveSetting('business', 'Ramnova demo')]);
      await loadSample(db);
      return user;
    } catch (e) {
      const raced = await db.get("SELECT * FROM users WHERE email='demo@ramnova.invalid'"); // two people opened the demo at once
      if (raced) return raced;
      throw e;
    }
  }
  if (demo) {
    api.post('/demo/start', async (c) => { await startSession(db, c, await demoUser(), cookie); return c.json({ ok: true }); });
    api.post('/demo/exit', async (c) => { await logout(db, c, cookie); return c.json({ ok: true }); });
    api.post('/demo/reset', async (c) => {
      if (!(await currentUser(db, c, cookie))) throw new HttpError(401, 'Please open the demo again.');
      await db.batch(TABLES.map((t) => `DELETE FROM ${t}`));
      await startSession(db, c, await demoUser(), cookie);
      return c.json({ ok: true });
    });
  }

  // Everything below needs a signed-in person.
  api.use(async (c, next) => {
    const user = await currentUser(db, c, cookie);
    if (!user) throw new HttpError(401, demo ? 'The demo has timed out. Open it again from the sign-in page.' : 'Please sign in.');
    c.set('user', user);
    await next();
  });
  const ownerOnly = (c) => { if (c.get('user').role !== 'owner') throw new HttpError(403, 'Only the owner can do that.'); };
  const notInDemo = () => { if (demo) throw new HttpError(403, 'That isn’t available in the demo.'); };
  const range = (c) => {
    const { from, to } = c.req.query();
    for (const d of [from, to]) if (d && !isDate(d)) throw bad('That date range isn’t valid.');
    return { from: from || null, to: to || null };
  };
  /** The dates plus any filters in the address, e.g. ?from=…&city=…&scheme=9%2B1. */
  const filters = (c) => ({ ...range(c), ...Object.fromEntries(FILTERS.map((k) => [k, c.req.query(k)?.trim() || null])) });
  const need = async (table, id, what) => { const row = await db.get(`SELECT * FROM ${table} WHERE id=?`, [id]); if (!row) throw new HttpError(404, `That ${what} no longer exists.`); return row; };

  /* ---------- dashboard ---------- */
  api.get('/dashboard', async (c) => {
    const r = range(c), p = within(r);
    const [status, bills, months, doctors, medicines, idle, recent, counts, owed] = await Promise.all([
      db.all(`SELECT l.status, COUNT(*) n, SUM(l.amount) amount, SUM(l.qty) qty FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE 1=1${p.sql} GROUP BY l.status`, p.args),
      db.get(`SELECT COUNT(*) n, COUNT(DISTINCT shop_id) shops FROM bills b WHERE 1=1${p.sql}`, p.args),
      db.all(`SELECT SUBSTR(b.bill_date,1,7) month, SUM(CASE WHEN l.status='matched' THEN l.amount ELSE 0 END) matched, SUM(CASE WHEN l.status='review' THEN l.amount ELSE 0 END) review,
                SUM(CASE WHEN l.status IN ('none','counter') THEN l.amount ELSE 0 END) other FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE 1=1${p.sql} GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, p.args),
      db.all(`SELECT d.id, d.name, SUM(c.amount) amount, SUM(c.qty) qty FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id JOIN doctors d ON d.id=c.doctor_id WHERE 1=1${p.sql} GROUP BY d.id ORDER BY amount DESC LIMIT 6`, p.args),
      db.all(`SELECT m.id, m.name, SUM(c.amount) amount, SUM(c.qty) qty FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id JOIN medicines m ON m.id=l.medicine_id WHERE 1=1${p.sql} GROUP BY m.id ORDER BY amount DESC LIMIT 6`, p.args),
      db.all(`SELECT d.id, d.name, m.name medicine, a.target_qty FROM doctor_medicines a JOIN doctors d ON d.id=a.doctor_id JOIN medicines m ON m.id=a.medicine_id
              WHERE a.end_date IS NULL AND d.active=1 AND NOT EXISTS (SELECT 1 FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id WHERE c.doctor_id=a.doctor_id AND l.medicine_id=a.medicine_id${p.sql}) ORDER BY d.name, m.name`, p.args),
      db.all(`SELECT b.id, b.bill_no, b.bill_date, b.total, s.name shop, SUM(l.status='review') review, SUM(l.status='none') none FROM bills b JOIN shops s ON s.id=b.shop_id JOIN bill_lines l ON l.bill_id=b.id WHERE 1=1${p.sql} GROUP BY b.id ORDER BY b.bill_date DESC, b.created_at DESC LIMIT 6`, p.args),
      db.get('SELECT (SELECT COUNT(*) FROM doctors WHERE active=1) doctors, (SELECT COUNT(*) FROM shops WHERE active=1) shops, (SELECT COUNT(*) FROM medicines WHERE active=1) medicines, (SELECT COUNT(*) FROM doctor_medicines WHERE end_date IS NULL) assignments, (SELECT COUNT(*) FROM bills) bills'),
      db.get(`SELECT SUM(o) total FROM (SELECT ${OUTSTANDING} o FROM shops s) WHERE o > 0`),
    ]);
    return c.json({ status: Object.fromEntries(status.map((s) => [s.status, s])), bills, months: months.reverse(), doctors, medicines, idle: idle.slice(0, 8), idleCount: idle.length, recent, counts, owed: owed?.total ?? 0 });
  });
  /** Everything entered so far, for the Guide page: how much there is, and what still needs attention. */
  api.get('/data-summary', async (c) => c.json(await db.get(`SELECT
    (SELECT COUNT(*) FROM doctors WHERE active=1) doctors, (SELECT COUNT(*) FROM shops WHERE active=1) shops, (SELECT COUNT(*) FROM medicines WHERE active=1) medicines, (SELECT COUNT(*) FROM reps WHERE active=1) reps,
    (SELECT COUNT(*) FROM doctor_medicines WHERE end_date IS NULL) medicine_links, (SELECT COUNT(*) FROM doctor_shops WHERE end_date IS NULL) shop_links, (SELECT COUNT(*) FROM (SELECT shop_id, medicine_id FROM tie_rules UNION SELECT shop_id, medicine_id FROM split_rules)) rules,
    (SELECT COUNT(*) FROM bills) bills, (SELECT MIN(bill_date) FROM bills) first_bill, (SELECT MAX(bill_date) FROM bills) last_bill, (SELECT COUNT(*) FROM payments) payments,
    (SELECT COUNT(*) FROM doctors d WHERE active=1 AND NOT EXISTS (SELECT 1 FROM doctor_medicines a WHERE a.doctor_id=d.id AND a.end_date IS NULL)) doctors_without_medicines,
    (SELECT COUNT(*) FROM doctors d WHERE active=1 AND NOT EXISTS (SELECT 1 FROM doctor_shops a WHERE a.doctor_id=d.id AND a.end_date IS NULL)) doctors_without_shops,
    (SELECT COUNT(*) FROM shops s WHERE active=1 AND NOT EXISTS (SELECT 1 FROM doctor_shops a WHERE a.shop_id=s.id AND a.end_date IS NULL)) shops_without_doctors,
    (SELECT COUNT(*) FROM bill_lines WHERE status='review') waiting, (SELECT COUNT(*) FROM bill_lines WHERE status='none') no_doctor,
    (SELECT created_at FROM imports ORDER BY created_at DESC LIMIT 1) last_import`)));
  api.get('/badge', async (c) => c.json(await db.get("SELECT COUNT(*) review FROM bill_lines WHERE status='review'")));

  /* ---------- names for pickers ---------- */
  api.get('/options', async (c) => {
    const [doctors, shops, medicines, reps, companies, schemes] = await Promise.all([
      db.all('SELECT id, name, area, active FROM doctors ORDER BY name'), db.all('SELECT id, name, code, city, area, active FROM shops ORDER BY name'),
      db.all('SELECT id, name, company, mrp, rate, gst_pct, active FROM medicines ORDER BY name'), db.all('SELECT id, name, active FROM reps ORDER BY name'),
      db.all(`SELECT DISTINCT ${COMPANY} name FROM medicines WHERE ${COMPANY} IS NOT NULL ORDER BY 1`), db.all("SELECT DISTINCT scheme name FROM bill_lines WHERE COALESCE(scheme,'')<>'' ORDER BY 1"),
    ]);
    // Two shops can share a name, so the picker also shows, and finds by, the address and the account number.
    for (const s of shops) s.sub = [address(s), s.code].filter(Boolean).join(' · ');
    return c.json({ doctors, shops, medicines, reps, companies: companies.map((r) => r.name), schemes: schemes.map((r) => r.name) });
  });

  /* ---------- doctors, shops, medicines, reps ---------- */
  const LISTS = {
    doctors: (p) => [`SELECT d.*, r.name rep, (SELECT COUNT(*) FROM doctor_medicines a WHERE a.doctor_id=d.id AND a.end_date IS NULL) medicines, (SELECT COUNT(*) FROM doctor_shops a WHERE a.doctor_id=d.id AND a.end_date IS NULL) shops,
        COALESCE(x.qty,0) qty, COALESCE(x.amount,0) amount, x.last FROM doctors d LEFT JOIN reps r ON r.id=d.rep_id
        LEFT JOIN (SELECT c.doctor_id, SUM(c.qty) qty, SUM(c.amount) amount, MAX(b.bill_date) last FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id WHERE 1=1${p.sql} GROUP BY 1) x ON x.doctor_id=d.id ORDER BY d.name`, p.args],
    shops: (p) => [`SELECT s.*, (SELECT COUNT(*) FROM doctor_shops a WHERE a.shop_id=s.id AND a.end_date IS NULL) doctors, COALESCE(x.n,0) bills, COALESCE(x.amount,0) amount, x.last, ${OUTSTANDING} outstanding FROM shops s
        LEFT JOIN (SELECT shop_id, COUNT(*) n, SUM(total) amount, MAX(bill_date) last FROM bills b WHERE 1=1${p.sql} GROUP BY 1) x ON x.shop_id=s.id ORDER BY s.name`, p.args],
    medicines: (p) => [`SELECT m.*, (SELECT COUNT(*) FROM doctor_medicines a WHERE a.medicine_id=m.id AND a.end_date IS NULL) doctors, COALESCE(x.qty,0) qty, COALESCE(x.amount,0) amount FROM medicines m
        LEFT JOIN (SELECT l.medicine_id, SUM(l.qty) qty, SUM(l.amount) amount FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE 1=1${p.sql} GROUP BY 1) x ON x.medicine_id=m.id ORDER BY m.name`, p.args],
    reps: (p) => [`SELECT r.*, (SELECT COUNT(*) FROM doctors d WHERE d.rep_id=r.id AND d.active=1) doctors, COALESCE(x.qty,0) qty, COALESCE(x.amount,0) amount, COALESCE(x.incentive,0) incentive FROM reps r
        LEFT JOIN (SELECT d.rep_id, SUM(c.qty) qty, SUM(c.amount) amount, SUM(c.amount*m.rep_pct/100) incentive FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id JOIN doctors d ON d.id=c.doctor_id JOIN medicines m ON m.id=l.medicine_id WHERE 1=1${p.sql} GROUP BY 1) x ON x.rep_id=r.id ORDER BY r.name`, p.args],
  };
  const stopLinks = (doctorId) => ['doctor_medicines', 'doctor_shops'].map((table) => ({ sql: `UPDATE ${table} SET end_date=? WHERE doctor_id=? AND end_date IS NULL`, args: [today(), doctorId] }));
  const linkScope = async (doctorId) => ({
    medicineIds: (await db.all('SELECT medicine_id id FROM doctor_medicines WHERE doctor_id=?', [doctorId])).map((r) => r.id),
    shopIds: (await db.all('SELECT shop_id id FROM doctor_shops WHERE doctor_id=?', [doctorId])).map((r) => r.id),
  });
  /** Rules a doctor out for one medicine at one shop, and forgets any saved answer there that names them. */
  const ruleOut = (shop_id, medicine_id, doctor_id) => {
    const row = [shop_id, medicine_id, doctor_id];
    return [{ sql: 'DELETE FROM suggestion_edits WHERE shop_id=? AND medicine_id=? AND doctor_id=?', args: row }, insert('suggestion_edits', { shop_id, medicine_id, doctor_id, kind: 'removed' }),
      { sql: 'DELETE FROM tie_rules WHERE shop_id=? AND medicine_id=? AND doctor_id=?', args: row },
      { sql: 'DELETE FROM split_rules WHERE shop_id=?1 AND medicine_id=?2 AND EXISTS (SELECT 1 FROM split_rules x WHERE x.shop_id=?1 AND x.medicine_id=?2 AND x.doctor_id=?3)', args: row }];
  };
  const uniqueName = async (kind, key, exceptId = '') => {
    const twin = await db.get(`SELECT name FROM ${kind} WHERE name_key=? AND id<>?`, [key, exceptId]);
    if (twin) throw new HttpError(409, `“${twin.name}” is already in the list. If this is a different ${ENTITIES[kind].one}, add something to the name, such as the area.`);
  };

  for (const kind of Object.keys(ENTITIES)) {
    const { one, prefix } = ENTITIES[kind];
    api.get(`/${kind}`, async (c) => c.json(await db.all(...LISTS[kind](within(range(c))))));
    api.post(`/${kind}`, async (c) => {
      const row = { id: newId(prefix), ...readEntity(kind, await c.req.json()), created_at: now() };
      await uniqueName(kind, row.name_key);
      if (row.rep_id) await need('reps', row.rep_id, 'rep');
      await db.batch([insert(kind, row)]);
      return c.json(row);
    });
    api.patch(`/${kind}/:id`, async (c) => {
      const id = c.req.param('id');
      const old = await need(kind, id, one);
      const row = readEntity(kind, await c.req.json(), true);
      if (!Object.keys(row).length) return c.json({ ok: true });
      if (row.name_key) await uniqueName(kind, row.name_key, id);
      if (row.rep_id) await need('reps', row.rep_id, 'rep');
      const stmts = [update(kind, id, row)];
      const stopping = kind === 'doctors' && row.active === 0 && old.active === 1;
      if (stopping) stmts.push(...stopLinks(id));
      const scope = stopping ? await linkScope(id) : null;
      await db.batch(stmts);
      if (scope) await rematch(db, scope);
      return c.json({ ok: true });
    });
    api.delete(`/${kind}/:id`, async (c) => {
      ownerOnly(c);
      const id = c.req.param('id');
      await need(kind, id, one);
      const used = await db.get({
        doctors: 'SELECT COUNT(*) n FROM credits WHERE doctor_id=?', shops: 'SELECT (SELECT COUNT(*) FROM bills WHERE shop_id=?1) + (SELECT COUNT(*) FROM payments WHERE shop_id=?1) n',
        medicines: 'SELECT COUNT(*) n FROM bill_lines WHERE medicine_id=?', reps: 'SELECT COUNT(*) n FROM payments WHERE rep_id=?',
      }[kind], [id]);
      if (used.n) throw new HttpError(409, `This ${one} has sales or payments recorded, so deleting it would break past reports. Mark it inactive instead.`);
      const scope = kind === 'doctors' ? await linkScope(id) : null;
      const col = { doctors: 'doctor_id', shops: 'shop_id', medicines: 'medicine_id' }[kind];
      const children = kind === 'reps' ? [{ sql: 'UPDATE doctors SET rep_id=NULL WHERE rep_id=?', args: [id] }]
        : ['tie_rules', 'split_rules', 'suggestion_edits', 'past_sales', 'doctor_medicines', 'doctor_shops'].filter((t) => !(t === 'doctor_medicines' && kind === 'shops') && !(t === 'doctor_shops' && kind === 'medicines')).map((t) => ({ sql: `DELETE FROM ${t} WHERE ${col}=?`, args: [id] }));
      if (kind === 'doctors') children.unshift(dropSplits(id));
      await db.batch([...children, { sql: `DELETE FROM ${kind} WHERE id=?`, args: [id] }]);
      if (scope) await rematch(db, scope);
      return c.json({ ok: true });
    });
  }

  /* ---------- one doctor: what is assigned, where it sells ---------- */
  api.get('/doctors/:id', async (c) => {
    const id = c.req.param('id'), r = range(c), p = within(r);
    const doctor = await need('doctors', id, 'doctor');
    const [rep, medicines, shops, cells, months, lines, monthCount] = await Promise.all([
      doctor.rep_id ? db.get('SELECT id, name FROM reps WHERE id=?', [doctor.rep_id]) : null,
      db.all('SELECT a.*, m.name, m.company, m.rate FROM doctor_medicines a JOIN medicines m ON m.id=a.medicine_id WHERE a.doctor_id=? ORDER BY m.name', [id]),
      db.all('SELECT a.*, s.name, s.area FROM doctor_shops a JOIN shops s ON s.id=a.shop_id WHERE a.doctor_id=? ORDER BY s.name', [id]),
      db.all(`SELECT l.medicine_id, m.name medicine, b.shop_id, s.name shop, SUM(c.qty) qty, SUM(c.amount) amount, MAX(b.bill_date) last FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id
              JOIN medicines m ON m.id=l.medicine_id JOIN shops s ON s.id=b.shop_id WHERE c.doctor_id=?${p.sql} GROUP BY l.medicine_id, b.shop_id`, [id, ...p.args]),
      db.all(`SELECT SUBSTR(b.bill_date,1,7) month, SUM(c.amount) amount, SUM(c.qty) qty FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id WHERE c.doctor_id=?${p.sql} GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, [id, ...p.args]),
      db.all(`SELECT l.id, b.id bill_id, b.bill_no, b.bill_date, s.name shop, m.name medicine, c.qty, l.qty line_qty, c.amount, c.source FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id
              JOIN medicines m ON m.id=l.medicine_id JOIN shops s ON s.id=b.shop_id WHERE c.doctor_id=?${p.sql} ORDER BY b.bill_date DESC, b.bill_no LIMIT 200`, [id, ...p.args]),
      monthsIn(db, r),
    ]);
    const waiting = await db.get(`SELECT COUNT(*) n, SUM(l.amount) amount FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE l.status='review'${p.sql}
      AND l.medicine_id IN (SELECT medicine_id FROM doctor_medicines WHERE doctor_id=?) AND b.shop_id IN (SELECT shop_id FROM doctor_shops WHERE doctor_id=?)`, [...p.args, id, id]);
    for (const m of medicines) m.target_total = m.target_qty && !m.end_date ? m.target_qty * monthCount(m.start_date) : null;
    const off = await db.all("SELECT medicine_id, shop_id FROM suggestion_edits WHERE doctor_id=? AND kind='removed'", [id]);
    return c.json({ doctor, rep, medicines, shops, cells, months: months.reverse(), lines, waiting, off });
  });

  /** What each shop has bought of each medicine, whoever it went to: in the period asked for, and every pair that has ever sold. */
  api.get('/pairs', async (c) => {
    const p = within(range(c)), sum = (col) => `SUM(CASE WHEN 1=1${p.sql} THEN l.${col} ELSE 0 END) ${col}`;
    return c.json(await db.all(`SELECT l.medicine_id, b.shop_id, ${sum('qty')}, ${sum('amount')} FROM bill_lines l JOIN bills b ON b.id=l.bill_id GROUP BY 1, 2`, [...p.args, ...p.args]));
  });

  /** Other doctors who already hold the same medicine at the same shop: the bills there will need a decision. */
  api.post('/overlaps', async (c) => {
    const { doctor_id = '', medicine_ids = [], shop_ids = [] } = await c.req.json();
    return c.json(await db.all(`SELECT d.name, m.name medicine, s.name shop FROM doctor_medicines a JOIN doctor_shops k ON k.doctor_id=a.doctor_id JOIN doctors d ON d.id=a.doctor_id JOIN medicines m ON m.id=a.medicine_id JOIN shops s ON s.id=k.shop_id
      WHERE a.end_date IS NULL AND k.end_date IS NULL AND a.doctor_id<>? AND a.medicine_id IN (SELECT value FROM json_each(?)) AND k.shop_id IN (SELECT value FROM json_each(?)) ORDER BY m.name, s.name LIMIT 50`,
    [doctor_id, JSON.stringify(medicine_ids), JSON.stringify(shop_ids)]));
  });

  /**
   * Saves a doctor's full set of medicines and shops.
   * Anything left out is stopped from today, so earlier bills keep their credit; with `erase` it is removed as if never added.
   * A medicine counts at every one of the doctor's shops. `pairs`, [{ medicine_id, shop_id, on }], switches it off or back on at single shops.
   */
  api.put('/doctors/:id/links', async (c) => {
    const id = c.req.param('id');
    await need('doctors', id, 'doctor');
    const body = await c.req.json();
    const before = await linkScope(id);
    const stmts = [];
    const touched = { medicineIds: new Set(), shopIds: new Set() };
    for (const [listKey, table, col, scopeKey, master] of [['medicines', 'doctor_medicines', 'medicine_id', 'medicineIds', 'medicines'], ['shops', 'doctor_shops', 'shop_id', 'shopIds', 'shops']]) {
      if (!Array.isArray(body[listKey])) continue;
      const known = new Set((await db.all(`SELECT id FROM ${master}`)).map((r) => r.id));
      const current = new Map((await db.all(`SELECT * FROM ${table} WHERE doctor_id=?`, [id])).map((r) => [r[col], r]));
      const wanted = new Set();
      for (const item of body[listKey]) {
        if (!known.has(item.id)) throw bad('One of those items no longer exists. Reload the page and try again.');
        wanted.add(item.id);
        const start = read.date(item.start_date, 'Count from');
        const row = { start_date: start, end_date: null };
        if (table === 'doctor_medicines') row.target_qty = read.positive(item.target_qty, 'Monthly target');
        const old = current.get(item.id);
        if (!old) stmts.push(insert(table, { doctor_id: id, [col]: item.id, ...row }));
        else stmts.push({ sql: `UPDATE ${table} SET ${Object.keys(row).map((k) => `${k}=?`).join(',')} WHERE doctor_id=? AND ${col}=?`, args: [...Object.values(row), id, item.id] });
        if (!old || old.start_date !== start || old.end_date) touched[scopeKey].add(item.id);
      }
      for (const [otherId, old] of current) {
        if (wanted.has(otherId)) continue;
        if (body.erase) {
          stmts.push({ sql: `DELETE FROM ${table} WHERE doctor_id=? AND ${col}=?`, args: [id, otherId] }, { sql: `DELETE FROM tie_rules WHERE doctor_id=? AND ${col}=?`, args: [id, otherId] }, { sql: `DELETE FROM suggestion_edits WHERE doctor_id=? AND ${col}=? AND kind='removed'`, args: [id, otherId] }, dropSplits(id, col, otherId));
          touched[scopeKey].add(otherId);
        } else if (!old.end_date) {
          stmts.push({ sql: `UPDATE ${table} SET end_date=? WHERE doctor_id=? AND ${col}=?`, args: [today(), id, otherId] });
          touched[scopeKey].add(otherId);
        }
      }
    }
    const pairs = Array.isArray(body.pairs) ? body.pairs : [];
    if (pairs.length) {
      const [meds, shops] = (await Promise.all(['medicines', 'shops'].map((t) => db.all(`SELECT id FROM ${t}`)))).map((rows) => new Set(rows.map((r) => r.id)));
      for (const { medicine_id, shop_id, on } of pairs) {
        if (!meds.has(medicine_id) || !shops.has(shop_id)) throw bad('One of those items no longer exists. Reload the page and try again.');
        stmts.push(...(on ? [{ sql: "DELETE FROM suggestion_edits WHERE shop_id=? AND medicine_id=? AND doctor_id=? AND kind='removed'", args: [shop_id, medicine_id, id] }] : ruleOut(shop_id, medicine_id, id)));
      }
    }
    await db.batch(stmts);
    const scope = { medicineIds: [...touched.medicineIds], shopIds: [...touched.shopIds], pairs };
    const { changed } = before && (scope.medicineIds.length || scope.shopIds.length || pairs.length) ? await rematch(db, scope) : { changed: 0 };
    return c.json({ ok: true, changed });
  });

  /* ---------- one shop, one medicine, one rep ---------- */
  api.get('/shops/:id', async (c) => {
    const id = c.req.param('id'), p = within(range(c));
    await need('shops', id, 'shop');
    const [shop, doctors, medicines, bills, payments] = await Promise.all([
      db.get(`SELECT s.*, ${OUTSTANDING} outstanding FROM shops s WHERE s.id=?`, [id]),
      db.all(`SELECT d.id, d.name, a.start_date, a.end_date, COALESCE(x.qty,0) qty, COALESCE(x.amount,0) amount FROM doctor_shops a JOIN doctors d ON d.id=a.doctor_id
        LEFT JOIN (SELECT c.doctor_id, SUM(c.qty) qty, SUM(c.amount) amount FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id WHERE b.shop_id=?${p.sql} GROUP BY 1) x ON x.doctor_id=d.id WHERE a.shop_id=? ORDER BY amount DESC, d.name`, [id, ...p.args, id]),
      db.all(`SELECT m.id, m.name, SUM(l.qty) qty, SUM(l.amount) amount, SUM(CASE WHEN l.status='matched' THEN l.qty ELSE 0 END) credited FROM bill_lines l JOIN bills b ON b.id=l.bill_id JOIN medicines m ON m.id=l.medicine_id WHERE b.shop_id=?${p.sql} GROUP BY m.id ORDER BY amount DESC`, [id, ...p.args]),
      db.all(`SELECT b.id, b.bill_no, b.bill_date, b.total, SUM(l.status='review') review, SUM(l.status='none') none, COUNT(*) lines FROM bills b JOIN bill_lines l ON l.bill_id=b.id WHERE b.shop_id=?${p.sql} GROUP BY b.id ORDER BY b.bill_date DESC`, [id, ...p.args]),
      db.all(`SELECT * FROM payments b WHERE shop_id=?${within(range(c), 'b.pay_date').sql} ORDER BY pay_date DESC`, [id, ...p.args]),
    ]);
    return c.json({ shop, doctors, medicines, bills, payments });
  });
  api.get('/medicines/:id', async (c) => {
    const id = c.req.param('id'), p = within(range(c));
    const medicine = await need('medicines', id, 'medicine');
    const [doctors, shops, totals] = await Promise.all([
      db.all(`SELECT d.id, d.name, d.area, a.target_qty, a.start_date, a.end_date, COALESCE(x.qty,0) qty, COALESCE(x.amount,0) amount FROM doctor_medicines a JOIN doctors d ON d.id=a.doctor_id
        LEFT JOIN (SELECT c.doctor_id, SUM(c.qty) qty, SUM(c.amount) amount FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id WHERE l.medicine_id=?${p.sql} GROUP BY 1) x ON x.doctor_id=d.id WHERE a.medicine_id=? ORDER BY amount DESC, d.name`, [id, ...p.args, id]),
      db.all(`SELECT s.id, s.name, s.area, s.city, SUM(l.qty) qty, SUM(l.amount) amount, SUM(CASE WHEN l.status='matched' THEN l.qty ELSE 0 END) credited, MAX(b.bill_date) last FROM bill_lines l JOIN bills b ON b.id=l.bill_id JOIN shops s ON s.id=b.shop_id WHERE l.medicine_id=?${p.sql} GROUP BY s.id ORDER BY amount DESC`, [id, ...p.args]),
      db.get(`SELECT COALESCE(SUM(l.qty),0) qty, COALESCE(SUM(l.free),0) free, COALESCE(SUM(l.amount),0) amount, COALESCE(SUM(CASE WHEN l.status='matched' THEN l.amount ELSE 0 END),0) credited FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE l.medicine_id=?${p.sql}`, [id, ...p.args]),
    ]);
    return c.json({ medicine, doctors, shops, totals });
  });
  api.get('/reps/:id', async (c) => {
    const id = c.req.param('id'), p = within(range(c));
    const rep = await need('reps', id, 'rep');
    const doctors = await db.all(`SELECT d.id, d.name, d.area, COALESCE(x.qty,0) qty, COALESCE(x.amount,0) amount, COALESCE(x.incentive,0) incentive, x.last FROM doctors d
      LEFT JOIN (SELECT c.doctor_id, SUM(c.qty) qty, SUM(c.amount) amount, SUM(c.amount*m.rep_pct/100) incentive, MAX(b.bill_date) last FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id JOIN medicines m ON m.id=l.medicine_id WHERE 1=1${p.sql} GROUP BY 1) x ON x.doctor_id=d.id WHERE d.rep_id=? ORDER BY amount DESC, d.name`, [...p.args, id]);
    return c.json({ rep, doctors });
  });

  /* ---------- bills ---------- */
  api.get('/bills', async (c) => {
    const p = narrowed(filters(c), { wholeBills: true });
    return c.json(await db.all(`SELECT b.id, b.bill_no, b.bill_date, b.total, b.shop_id, s.name shop, s.code, s.area, s.city, COUNT(l.id) lines, COALESCE(SUM(l.status='matched'),0) matched, COALESCE(SUM(l.status='review'),0) review, COALESCE(SUM(l.status='none'),0) none,
        (SELECT GROUP_CONCAT(name, ', ') FROM (SELECT DISTINCT d.name FROM credits c JOIN bill_lines x ON x.id=c.line_id JOIN doctors d ON d.id=c.doctor_id WHERE x.bill_id=b.id)) doctors
      FROM bills b JOIN shops s ON s.id=b.shop_id LEFT JOIN bill_lines l ON l.bill_id=b.id WHERE 1=1${p.sql} GROUP BY b.id ORDER BY b.bill_date DESC, b.created_at DESC, b.bill_no DESC`, p.args));
  });
  const withCandidates = async (lines) => {
    const [dm, ds, edits, sales] = await Promise.all([
      db.all('SELECT a.*, d.name FROM doctor_medicines a JOIN doctors d ON d.id=a.doctor_id'), db.all('SELECT a.*, d.name FROM doctor_shops a JOIN doctors d ON d.id=a.doctor_id'),
      db.all('SELECT e.*, d.name FROM suggestion_edits e JOIN doctors d ON d.id=e.doctor_id'),
      // What is known for certain about who prescribed what: written on a bill, chosen by hand or by a saved rule. Automatic matches are left out.
      db.all(`SELECT doctor_id, medicine_id, shop_id, SUM(qty) qty FROM (
          SELECT c.doctor_id, l.medicine_id, b.shop_id, c.qty FROM credits c JOIN bill_lines l ON l.id=c.line_id JOIN bills b ON b.id=l.bill_id WHERE c.source<>'auto'
          UNION ALL SELECT doctor_id, medicine_id, shop_id, qty FROM past_sales) GROUP BY 1, 2, 3 HAVING SUM(qty) > 0`),
    ]);
    const salesOf = new Map();
    for (const x of sales) salesOf.set(x.doctor_id, [...(salesOf.get(x.doctor_id) ?? []), x]);
    const creditRows = lines.length ? await db.all('SELECT c.*, d.name FROM credits c JOIN doctors d ON d.id=c.doctor_id WHERE c.line_id IN (SELECT value FROM json_each(?))', [JSON.stringify(lines.map((l) => l.id))]) : [];
    return lines.map((l) => {
      const med = dm.filter((a) => a.medicine_id === l.medicine_id && activeOn(a, l.bill_date));
      const shop = ds.filter((a) => a.shop_id === l.shop_id && activeOn(a, l.bill_date));
      const ids = new Map();
      for (const a of med) ids.set(a.doctor_id, { id: a.doctor_id, name: a.name, medicine: true, shop: false });
      for (const a of shop) ids.set(a.doctor_id, { ...(ids.get(a.doctor_id) ?? { id: a.doctor_id, name: a.name, medicine: false }), shop: true });
      for (const e of edits) {
        if (e.medicine_id !== l.medicine_id || e.shop_id !== l.shop_id) continue;
        ids.set(e.doctor_id, { ...(ids.get(e.doctor_id) ?? { id: e.doctor_id, name: e.name, medicine: false, shop: false }), [e.kind]: true });
      }
      const credits = creditRows.filter((x) => x.line_id === l.id);
      const candidates = [...ids.values()].map((d) => {
        const own = credits.find((x) => x.doctor_id === d.id && x.source !== 'auto')?.qty ?? 0; // this line itself is not past evidence
        const sold = (test) => (salesOf.get(d.id) ?? []).filter(test).reduce((t, x) => t + x.qty, 0);
        return {
          ...d, here: Math.max(0, round2(sold((x) => x.medicine_id === l.medicine_id && x.shop_id === l.shop_id) - own)),
          atShop: round2(sold((x) => x.shop_id === l.shop_id && x.medicine_id !== l.medicine_id)), elsewhere: round2(sold((x) => x.medicine_id === l.medicine_id && x.shop_id !== l.shop_id)),
          ended: [...med, ...shop].filter((a) => a.doctor_id === d.id && a.end_date).map((a) => a.end_date).sort()[0] ?? null,
        };
      });
      const rank = (d) => [d.here, d.medicine + d.shop, d.ended ? 0 : 1, d.atShop, d.elsewhere];
      candidates.sort((a, b) => { const x = rank(a), y = rank(b); const i = x.findIndex((v, n) => v !== y[n]); return i < 0 ? a.name.localeCompare(b.name) : y[i] - x[i]; });
      return { ...l, credits, candidates };
    });
  };
  api.get('/bills/:id', async (c) => {
    const id = c.req.param('id');
    const bill = await db.get('SELECT b.*, s.name shop, s.code shop_code, s.area, s.city, s.phone, i.filename FROM bills b JOIN shops s ON s.id=b.shop_id LEFT JOIN imports i ON i.id=b.import_id WHERE b.id=?', [id]);
    if (!bill) throw new HttpError(404, 'That bill no longer exists.');
    const lines = await db.all('SELECT l.*, m.name medicine, m.company, b.shop_id, b.bill_date FROM bill_lines l JOIN medicines m ON m.id=l.medicine_id JOIN bills b ON b.id=l.bill_id WHERE l.bill_id=? ORDER BY l.pos', [id]);
    return c.json({ ...bill, lines: await withCandidates(lines) });
  });

  async function readBill(body, exceptId = '', saved = new Map()) {
    const bill = { bill_no: read.text(body.bill_no, 'Bill number'), bill_date: read.date(body.bill_date, 'Bill date'), shop_id: body.shop_id, notes: read.text(body.notes, 'Notes') };
    if (!bill.bill_no) throw bad('Enter the bill number.');
    if (!bill.bill_date) throw bad('Enter the bill date.');
    if (!bill.shop_id) throw bad('Choose the shop.');
    await need('shops', bill.shop_id, 'shop');
    if (await db.get('SELECT 1 x FROM bills WHERE UPPER(bill_no)=UPPER(?) AND shop_id=? AND id<>?', [bill.bill_no, bill.shop_id, exceptId])) throw new HttpError(409, `Bill ${bill.bill_no} is already entered for this shop.`);
    if (!Array.isArray(body.lines) || !body.lines.length) throw bad('Add at least one medicine.');
    const meds = new Set((await db.all('SELECT id FROM medicines WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(body.lines.map((l) => l.medicine_id))])).map((r) => r.id));
    const docs = new Set((await db.all('SELECT id FROM doctors')).map((r) => r.id));
    const lines = body.lines.map((l, i) => {
      const at = `Line ${i + 1}`;
      if (!meds.has(l.medicine_id)) throw bad(`${at}: choose a medicine.`);
      const qty = read.number(l.qty, `${at}: quantity`);
      if (!qty) throw bad(`${at}: enter a quantity.`);
      const row = {
        medicine_id: l.medicine_id, pos: i, batch: read.text(l.batch, 'Batch'), expiry: read.text(l.expiry, 'Expiry'), qty, free: read.positive(l.free, `${at}: free quantity`) ?? 0,
        mrp: read.positive(l.mrp, `${at}: MRP`), rate: read.positive(l.rate, `${at}: rate`), discount_pct: read.percent(l.discount_pct, `${at}: discount`), gst_pct: read.percent(l.gst_pct, `${at}: GST`),
        scheme: read.text(l.scheme, 'Scheme'),
      };
      if (row.rate == null) throw bad(`${at}: enter the rate.`);
      if (l.doctor_id && !docs.has(l.doctor_id)) throw bad(`${at}: that doctor no longer exists.`);
      const before = saved.get(l.id);
      row.net_rate = before && samePrice(row, before) ? before.net_rate : null;
      return { row: { ...row, amount: editedAmount(row, before) }, id: l.id, doctor_id: l.doctor_id || null };
    });
    bill.total = round2(lines.reduce((t, l) => t + l.row.amount, 0));
    return { bill, lines };
  }
  const lineInsert = (billId, { row, doctor_id }) => {
    const id = newId('lin');
    const out = [insert('bill_lines', { id, bill_id: billId, ...row, status: doctor_id ? 'matched' : 'none', locked: doctor_id ? 1 : 0 })];
    if (doctor_id) out.push(insert('credits', { line_id: id, doctor_id, qty: row.qty, amount: row.amount, source: 'manual' }));
    return out;
  };
  api.post('/bills', async (c) => {
    const { bill, lines } = await readBill(await c.req.json());
    const id = newId('bil');
    await db.batch([insert('bills', { id, ...bill, created_at: now() }), ...lines.flatMap((l) => lineInsert(id, l))]);
    await rematch(db, { billIds: [id] });
    return c.json({ id });
  });
  api.put('/bills/:id', async (c) => {
    const id = c.req.param('id');
    await need('bills', id, 'bill');
    const old = new Map((await db.all('SELECT * FROM bill_lines WHERE bill_id=?', [id])).map((l) => [l.id, l]));
    const { bill, lines } = await readBill(await c.req.json(), id, old);
    const oldCredits = await db.all('SELECT c.* FROM credits c JOIN bill_lines l ON l.id=c.line_id WHERE l.bill_id=?', [id]);
    const stmts = [update('bills', id, bill)];
    for (const line of lines) {
      const prev = old.get(line.id);
      if (!prev) { stmts.push(...lineInsert(id, line)); continue; }
      old.delete(line.id);
      const mine = oldCredits.filter((x) => x.line_id === prev.id);
      const sameItem = prev.medicine_id === line.row.medicine_id;
      const choseDoctor = line.doctor_id && !(mine.length === 1 && mine[0].doctor_id === line.doctor_id && sameItem);
      // Keep a hand-made choice when only prices changed; a changed medicine or split quantity has to be matched afresh.
      const keep = !choseDoctor && prev.locked && sameItem && (mine.length <= 1 || prev.qty === line.row.qty);
      stmts.push(update('bill_lines', prev.id, { ...line.row, ...(choseDoctor ? { status: 'matched', reason: null, locked: 1 } : keep ? {} : { status: 'none', reason: null, locked: 0 }) }));
      stmts.push({ sql: 'DELETE FROM credits WHERE line_id=?', args: [prev.id] });
      if (choseDoctor) stmts.push(insert('credits', { line_id: prev.id, doctor_id: line.doctor_id, qty: line.row.qty, amount: line.row.amount, source: 'manual' }));
      else if (keep && mine.length) {
        const shares = mine.length === 1 ? [{ doctor_id: mine[0].doctor_id, qty: line.row.qty }] : mine;
        for (const s of splitLine(line.row, shares)) stmts.push(insert('credits', { line_id: prev.id, ...s, source: mine[0].source }));
      }
    }
    for (const lineId of old.keys()) stmts.push({ sql: 'DELETE FROM credits WHERE line_id=?', args: [lineId] }, { sql: 'DELETE FROM bill_lines WHERE id=?', args: [lineId] });
    await db.batch(stmts);
    await rematch(db, { billIds: [id] });
    return c.json({ id });
  });
  api.delete('/bills/:id', async (c) => { await need('bills', c.req.param('id'), 'bill'); await db.batch(deleteBills('b.id=?', [c.req.param('id')])); return c.json({ ok: true }); });

  /* ---------- lines that need a person ---------- */
  api.get('/review', async (c) => {
    const status = c.req.query('status') === 'none' ? 'none' : 'review';
    const p = within(range(c));
    const base = `FROM bill_lines l JOIN bills b ON b.id=l.bill_id JOIN medicines m ON m.id=l.medicine_id JOIN shops s ON s.id=b.shop_id WHERE l.status=?${p.sql}`;
    // Same medicine, same shop, same reason is one decision, however many bills it appears on.
    const groups = await db.all(`SELECT l.medicine_id, b.shop_id, l.reason, m.name medicine, m.company, s.name shop, s.area, s.city, COUNT(*) lines, SUM(l.qty) qty, SUM(l.amount) amount, MAX(b.bill_date) bill_date, MIN(b.bill_date) first_date, MIN(l.id) id ${base} GROUP BY l.medicine_id, b.shop_id, l.reason ORDER BY amount DESC LIMIT 100`, [status, ...p.args]);
    const total = await db.get(`SELECT COUNT(*) lines, COALESCE(SUM(l.amount),0) amount, COUNT(DISTINCT l.medicine_id || b.shop_id || COALESCE(l.reason,'')) groups ${base}`, [status, ...p.args]);
    return c.json({ total, groups: (await withCandidates(groups)).map(({ credits, ...g }) => g) });
  });
  api.get('/review/lines', async (c) => {
    const p = within(range(c));
    const lines = await db.all(`SELECT l.*, b.bill_no, b.bill_date, b.shop_id, m.name medicine FROM bill_lines l JOIN bills b ON b.id=l.bill_id JOIN medicines m ON m.id=l.medicine_id WHERE l.status IN ('review','none') AND l.medicine_id=? AND b.shop_id=?${p.sql} ORDER BY b.bill_date DESC LIMIT 200`, [c.req.query('medicine') ?? '', c.req.query('shop') ?? '', ...p.args]);
    return c.json(await withCandidates(lines));
  });

  /**
   * Always credit this medicine at this shop to one doctor (doctor_id), or share it between several (shares: [{ doctor_id, pct }]).
   * Adds any missing assignment or link, and settles ties. With `include_hand`, lines whose doctor was chosen by hand follow it too.
   */
  api.post('/review/always', async (c) => {
    const { medicine_id, shop_id, doctor_id, shares, since, include_hand } = await c.req.json();
    await Promise.all([need('medicines', medicine_id ?? '', 'medicine'), need('shops', shop_id ?? '', 'shop')]);
    const parts = Array.isArray(shares) ? shares.map((s) => ({ doctor_id: s.doctor_id, pct: Number(s.pct) })) : [{ doctor_id, pct: 100 }];
    try { splitByPercent({ qty: 100, amount: 100 }, parts); } catch (e) { throw bad(e.message); }
    for (const p of parts) await need('doctors', p.doctor_id ?? '', 'doctor');
    const first = read.date(since, 'Date') ?? '9999-12-31';
    // An existing "count from" date is kept, unless the bill being settled is older than it.
    const link = (table, col, other, doctor) => ({ sql: `INSERT INTO ${table} (doctor_id, ${col}) VALUES (?,?) ON CONFLICT (doctor_id, ${col}) DO UPDATE SET end_date=NULL, start_date=CASE WHEN start_date > ? THEN ? ELSE start_date END`, args: [doctor, other, first, first] });
    const pair = [shop_id, medicine_id];
    const stmts = [
      ...parts.flatMap((p) => [link('doctor_medicines', 'medicine_id', medicine_id, p.doctor_id), link('doctor_shops', 'shop_id', shop_id, p.doctor_id),
        { sql: "DELETE FROM suggestion_edits WHERE shop_id=? AND medicine_id=? AND doctor_id=? AND kind='removed'", args: [...pair, p.doctor_id] }]),
      { sql: 'DELETE FROM tie_rules WHERE shop_id=? AND medicine_id=?', args: pair }, { sql: 'DELETE FROM split_rules WHERE shop_id=? AND medicine_id=?', args: pair },
      ...(parts.length === 1 ? [insert('tie_rules', { shop_id, medicine_id, doctor_id: parts[0].doctor_id })] : parts.map((p) => insert('split_rules', { shop_id, medicine_id, ...p }))),
    ];
    if (include_hand) stmts.push({ sql: "UPDATE bill_lines SET locked=0 WHERE locked=1 AND status='matched' AND medicine_id=? AND bill_id IN (SELECT id FROM bills WHERE shop_id=?) AND id IN (SELECT line_id FROM credits WHERE source='manual')", args: [medicine_id, shop_id] });
    await db.batch(stmts);
    return c.json(await rematch(db, { shopIds: [shop_id], medicineIds: [medicine_id] }));
  });

  /** Forgets the saved answer for one medicine at one shop, so its lines wait for a decision again. Lines chosen by hand stay. */
  api.post('/review/forget', async (c) => {
    const { medicine_id, shop_id } = await c.req.json();
    await Promise.all([need('medicines', medicine_id ?? '', 'medicine'), need('shops', shop_id ?? '', 'shop')]);
    await db.batch(['tie_rules', 'split_rules'].map((t) => ({ sql: `DELETE FROM ${t} WHERE shop_id=? AND medicine_id=?`, args: [shop_id, medicine_id] })));
    return c.json(await rematch(db, { pair: { shop_id, medicine_id } }));
  });

  /**
   * Every medicine at a shop that two or more doctors have today, with the saved answer: one doctor, a split, or none yet (it asks each time).
   * `doctor` keeps only the pairs that doctor is part of. Quantities are for the period asked for; `ever` says whether it has sold at all.
   */
  api.get('/shared', async (c) => {
    const only = c.req.query('doctor') || null, p = within(range(c));
    const sold = (sql, args) => db.all(`SELECT b.shop_id, l.medicine_id, SUM(l.qty) qty, SUM(l.amount) amount, SUM(l.status='matched' AND EXISTS (SELECT 1 FROM credits c WHERE c.line_id=l.id AND c.source='manual')) hand FROM bill_lines l JOIN bills b ON b.id=l.bill_id WHERE 1=1${sql} GROUP BY 1, 2`, args);
    const [doctors, medicines, shops, dm, ds, edits, rules, splits, ever, period, known] = await Promise.all([
      db.all('SELECT id, name FROM doctors'), db.all('SELECT id, name FROM medicines'), db.all('SELECT id, name, area, city FROM shops'),
      db.all('SELECT doctor_id, medicine_id FROM doctor_medicines WHERE end_date IS NULL'), db.all('SELECT doctor_id, shop_id FROM doctor_shops WHERE end_date IS NULL'),
      db.all('SELECT * FROM suggestion_edits'), db.all('SELECT * FROM tie_rules'), db.all('SELECT * FROM split_rules'), sold('', []), sold(p.sql, p.args), db.all(KNOWN_SALES),
    ]);
    const by = (rows, key) => { const map = new Map(); for (const r of rows) map.set(key(r), [...(map.get(key(r)) ?? []), r]); return map; };
    const pairOf = (r) => `${r.medicine_id}|${r.shop_id}`;
    const named = (rows) => new Map(rows.map((r) => [r.id, r]));
    const doctor = named(doctors), medicine = named(medicines), shop = named(shops), medsOf = by(dm, (r) => r.doctor_id), edit = by(edits, pairOf), split = by(splits, pairOf), past = by(known, pairOf);
    const one = new Map(rules.map((r) => [pairOf(r), r.doctor_id])), all = new Map(ever.map((r) => [pairOf(r), r])), now = new Map(period.map((r) => [pairOf(r), r]));
    const fits = new Map();
    for (const k of ds) for (const m of medsOf.get(k.doctor_id) ?? []) { const key = `${m.medicine_id}|${k.shop_id}`; if (!fits.has(key)) fits.set(key, new Set()); fits.get(key).add(k.doctor_id); }
    const out = [];
    for (const [key, set] of fits) {
      for (const e of edit.get(key) ?? []) if (e.kind === 'removed') set.delete(e.doctor_id);
      if (set.size) for (const e of edit.get(key) ?? []) if (e.kind === 'added') set.add(e.doctor_id);
      if (set.size < 2 || (only && !set.has(only))) continue;
      const [medicine_id, shop_id] = key.split('|'), s = shop.get(shop_id);
      const parts = one.has(key) ? [{ id: one.get(key), pct: 100 }] : (split.get(key) ?? []).map((r) => ({ id: r.doctor_id, pct: r.pct }));
      const sales = now.get(key);
      out.push({
        medicine_id, shop_id, medicine: medicine.get(medicine_id).name, shop: s.name, area: s.area, city: s.city, ever: all.has(key), hand: all.get(key)?.hand ?? 0, qty: sales?.qty ?? 0, amount: round2(sales?.amount ?? 0),
        kind: !parts.length ? 'ask' : parts.some((x) => !set.has(x.id)) ? 'stopped' : parts.length === 1 ? 'one' : 'split',
        parts: parts.map((x) => ({ ...x, name: doctor.get(x.id).name })).sort((a, b) => b.pct - a.pct),
        doctors: [...set].map((id) => ({ id, name: doctor.get(id).name, here: (past.get(key) ?? []).find((x) => x.id === id)?.qty ?? 0 })).sort((a, b) => b.here - a.here || a.name.localeCompare(b.name)),
      });
    }
    return c.json(out.sort((a, b) => b.ever - a.ever || b.amount - a.amount || a.medicine.localeCompare(b.medicine) || a.shop.localeCompare(b.shop)));
  });

  /** Changes who is suggested for one medicine at one shop. action: remove (wrong name), add (missing name) or reset (as if never changed). */
  api.post('/review/suggestion', async (c) => {
    const { medicine_id, shop_id, doctor_id, action } = await c.req.json();
    await Promise.all([need('medicines', medicine_id ?? '', 'medicine'), need('shops', shop_id ?? '', 'shop'), need('doctors', doctor_id ?? '', 'doctor')]);
    const row = [shop_id, medicine_id, doctor_id];
    const stmts = [{ sql: 'DELETE FROM suggestion_edits WHERE shop_id=? AND medicine_id=? AND doctor_id=?', args: row }];
    if (action === 'remove') stmts.push(...ruleOut(...row));
    else if (action === 'add') stmts.push(insert('suggestion_edits', { shop_id, medicine_id, doctor_id, kind: 'added' }));
    else if (action !== 'reset') throw bad('Unknown action.');
    await db.batch(stmts);
    return c.json(await rematch(db, { pair: { shop_id, medicine_id } }));
  });

  /**
   * Every bill line, for checking: lines with the same medicine, shop and answer come as one. `by` says who settled it: you (by hand, or by an
   * "always" rule), self (only one doctor fitted, or the bill named the doctor) or nobody (no doctor yet).
   * Past sales here are only what older sheets or the bills themselves say, never the answers being checked.
   */
  api.get('/review/answers', async (c) => {
    const p = within(range(c));
    const from = `FROM bill_lines l JOIN bills b ON b.id=l.bill_id`, where = `WHERE 1=1${p.sql}`;
    const [splits, lines, credits, known] = await Promise.all([
      db.all('SELECT * FROM split_rules'),
      db.all(`SELECT l.id, l.bill_id, l.medicine_id, l.qty, l.amount, l.status, l.reason, l.locked, l.checked, b.bill_no, b.bill_date, b.shop_id, m.name medicine, s.name shop, s.area, s.city ${from} JOIN medicines m ON m.id=l.medicine_id JOIN shops s ON s.id=b.shop_id ${where} ORDER BY b.bill_date, b.bill_no`, p.args),
      db.all(`SELECT c.*, d.name ${from} JOIN credits c ON c.line_id=l.id JOIN doctors d ON d.id=c.doctor_id ${where}`, p.args),
      db.all(KNOWN_SALES),
    ]);
    const creditsOf = new Map(), pastOf = new Map(), groups = new Map();
    for (const x of credits) creditsOf.set(x.line_id, [...(creditsOf.get(x.line_id) ?? []), x]);
    for (const { shop_id, medicine_id, ...x } of known) pastOf.set(`${shop_id}|${medicine_id}`, [...(pastOf.get(`${shop_id}|${medicine_id}`) ?? []), x]);
    for (const l of lines) {
      const mine = creditsOf.get(l.id) ?? [], open = l.status === 'review' || l.status === 'none', how = open ? l.status : l.status === 'counter' ? 'counter' : mine[0]?.source ?? 'manual';
      const key = answerKey(l.status, mine), checked = !open && l.checked === key;
      // Shares chosen by hand can differ from line to line; a rule's are the same apart from rounding.
      const share = mine.map((x) => `${x.doctor_id}${how === 'manual' ? Math.round((x.qty * 100) / l.qty) : ''}`).sort().join(',');
      const at = [l.medicine_id, l.shop_id, how, l.reason, share, checked].join('|');
      const g = groups.get(at) ?? { key: at, medicine_id: l.medicine_id, medicine: l.medicine, shop_id: l.shop_id, shop: l.shop, area: l.area, city: l.city, status: l.status, reason: l.reason, how, by: open ? 'nobody' : how === 'auto' || how === 'bill' ? 'self' : 'you', checked, qty: 0, amount: 0, locked: 0, doctors: [], lines: [] };
      g.qty = round2(g.qty + l.qty); g.amount = round2(g.amount + l.amount); g.locked ||= l.locked;
      g.lines.push({ id: l.id, bill_id: l.bill_id, bill_no: l.bill_no, bill_date: l.bill_date, qty: l.qty, amount: l.amount, answer: key });
      for (const x of mine) {
        let d = g.doctors.find((y) => y.id === x.doctor_id);
        // A saved split says its own percentages; small quantities round them.
        if (!d) g.doctors.push(d = { id: x.doctor_id, name: x.name, qty: 0, amount: 0, pct: how === 'rule' ? splits.find((r) => r.shop_id === l.shop_id && r.medicine_id === l.medicine_id && r.doctor_id === x.doctor_id)?.pct ?? null : null });
        d.qty = round2(d.qty + x.qty); d.amount = round2(d.amount + x.amount);
      }
      groups.set(at, g);
    }
    return c.json([...groups.values()].map((g) => {
      const past = pastOf.get(`${g.shop_id}|${g.medicine_id}`) ?? [];
      return { ...g, doctors: g.doctors.sort((a, b) => b.amount - a.amount), past, verdict: g.by === 'nobody' ? 'open' : g.how === 'bill' ? 'good' : verdict(g.doctors.map((d) => d.id), past) };
    }));
  });
  /** Ticks answers as correct, or takes the tick off. Each line comes with the answer that was on screen, so one that changed meanwhile isn't ticked unseen. */
  api.post('/review/checked', async (c) => {
    const { lines, checked } = await c.req.json();
    if (!Array.isArray(lines) || !lines.length) throw bad('Choose at least one line.');
    const ids = JSON.stringify(lines.map((l) => l.id));
    const [rows, credits] = await Promise.all([db.all('SELECT id, status FROM bill_lines WHERE id IN (SELECT value FROM json_each(?))', [ids]), db.all('SELECT * FROM credits WHERE line_id IN (SELECT value FROM json_each(?))', [ids])]);
    const now = new Map(rows.map((r) => [r.id, answerKey(r.status, credits.filter((x) => x.line_id === r.id))]));
    if (rows.some((r) => r.status === 'review' || r.status === 'none')) throw bad('Choose the doctor before ticking it as correct.');
    if (lines.some((l) => now.get(l.id) !== l.answer)) throw new HttpError(409, 'One of these answers was changed meanwhile. Reload the page and look again.');
    await db.batch(lines.map((l) => update('bill_lines', l.id, { checked: checked === false ? null : l.answer })));
    return c.json({ ok: true, lines: lines.length });
  });

  /** Settles specific lines by hand. action: credit (shares, by qty or by pct), counter (no doctor) or reset (match automatically again). */
  api.post('/lines/settle', async (c) => {
    const { line_ids, action, shares } = await c.req.json();
    if (!Array.isArray(line_ids) || !line_ids.length) throw bad('Choose at least one line.');
    const lines = await db.all('SELECT * FROM bill_lines WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(line_ids)]);
    if (lines.length !== new Set(line_ids).size) throw new HttpError(404, 'One of those lines no longer exists.');
    const stmts = [];
    for (const line of lines) {
      stmts.push({ sql: 'DELETE FROM credits WHERE line_id=?', args: [line.id] });
      if (action === 'credit') {
        let parts;
        try { parts = shares?.length > 1 && shares.every((x) => x.pct != null) ? splitByPercent(line, shares) : splitLine(line, shares?.length === 1 ? [{ doctor_id: shares[0].doctor_id, qty: line.qty }] : shares ?? []); } catch (e) { throw bad(e.message); }
        const found = await db.get('SELECT COUNT(*) n FROM doctors WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(parts.map((s) => s.doctor_id))]);
        if (found.n !== parts.length) throw bad('One of those doctors no longer exists.');
        for (const s of parts) stmts.push(insert('credits', { line_id: line.id, ...s, source: 'manual' }));
        stmts.push(update('bill_lines', line.id, { status: 'matched', reason: null, locked: 1 }));
      } else if (action === 'counter') stmts.push(update('bill_lines', line.id, { status: 'counter', reason: null, locked: 1 }));
      else if (action === 'reset') stmts.push(update('bill_lines', line.id, { status: 'none', reason: null, locked: 0 }));
      else throw bad('Unknown action.');
    }
    await db.batch(stmts);
    if (action === 'reset') await rematch(db, { billIds: [...new Set(lines.map((l) => l.bill_id))] });
    return c.json({ ok: true, lines: lines.length });
  });

  /* ---------- payments ---------- */
  api.get('/payments', async (c) => {
    const p = within(range(c), 'p.pay_date');
    return c.json(await db.all(`SELECT p.*, s.name shop, r.name rep FROM payments p LEFT JOIN shops s ON s.id=p.shop_id LEFT JOIN reps r ON r.id=p.rep_id WHERE 1=1${p.sql} ORDER BY p.pay_date DESC, p.created_at DESC`, p.args));
  });
  async function readPayment(b) {
    const row = {
      pay_date: read.date(b.pay_date, 'Date'), direction: b.direction === 'out' ? 'out' : 'in', shop_id: b.shop_id || null, rep_id: b.rep_id || null,
      amount: read.positive(b.amount, 'Amount'), mode: read.text(b.mode, 'Mode'), category: read.text(b.category, 'Category'), ref: read.text(b.ref, 'Reference'), note: read.text(b.note, 'Note'),
    };
    if (!row.pay_date) throw bad('Enter the date.');
    if (!row.amount) throw bad('Enter the amount.');
    if (row.shop_id && row.rep_id) throw bad('Choose either a shop or a rep, not both.');
    if (row.shop_id) await need('shops', row.shop_id, 'shop');
    if (row.rep_id) await need('reps', row.rep_id, 'rep');
    return row;
  }
  api.post('/payments', async (c) => { const row = { id: newId('pay'), ...(await readPayment(await c.req.json())), created_at: now() }; await db.batch([insert('payments', row)]); return c.json(row); });
  api.put('/payments/:id', async (c) => { const id = c.req.param('id'); await need('payments', id, 'payment'); await db.batch([update('payments', id, await readPayment(await c.req.json()))]); return c.json({ ok: true }); });
  api.delete('/payments/:id', async (c) => { ownerOnly(c); await need('payments', c.req.param('id'), 'payment'); await db.batch([{ sql: 'DELETE FROM payments WHERE id=?', args: [c.req.param('id')] }]); return c.json({ ok: true }); });

  /* ---------- Excel in ---------- */
  api.post('/import', async (c) => c.json(await runImport(db, { ...(await c.req.json()), userName: c.get('user').name })));
  api.get('/imports', async (c) => c.json(await db.all('SELECT i.*, (SELECT COUNT(*) FROM bills b WHERE b.import_id=i.id) bills_left FROM imports i ORDER BY created_at DESC LIMIT 100')));
  api.delete('/imports/:id', async (c) => {
    ownerOnly(c);
    const imp = await need('imports', c.req.param('id'), 'import');
    if (imp.kind !== 'bills') throw bad('Only bill imports can be undone.');
    await db.batch([...deleteBills('b.import_id=?', [imp.id]), { sql: 'DELETE FROM imports WHERE id=?', args: [imp.id] }]);
    return c.json({ ok: true });
  });

  /* ---------- reports and Excel out ---------- */
  api.get('/reports', (c) => c.json(Object.entries(REPORTS).map(([key, r]) => ({ key, title: r.title, about: r.about }))));
  api.get('/reports/:name', async (c) => { const r = await runReport(db, c.req.param('name'), filters(c)); if (!r) throw new HttpError(404, 'No such report.'); return c.json(r); });
  const send = (c, buffer, filename) => c.body(buffer, 200, { 'Content-Type': XLSX, 'Content-Disposition': `attachment; filename="${filename}.xlsx"` });
  const spell = ({ from, to }) => (from || to ? `${from ?? 'start'} to ${to ?? today()}` : `up to ${today()}`);
  api.get('/excel/report/:name', async (c) => {
    const r = await runReport(db, c.req.param('name'), filters(c));
    if (!r) throw new HttpError(404, 'No such report.');
    return send(c, await workbook([{ name: r.title, columns: r.columns, rows: r.rows, totals: r.totals }]), `${r.title} ${spell(range(c))}`.replace(/[^\w ,-]/g, ''));
  });
  api.get('/excel/template/:kind', async (c) => { const kind = c.req.param('kind'); if (!Object.hasOwn(KINDS, kind)) throw new HttpError(404, 'No such format.'); return send(c, await template(kind), `Ramnova ${KINDS[kind].label} format`); });

  /** The same columns the importer reads, so a downloaded sheet can be edited and imported back. */
  const DATA = {
    doctors: () => db.all('SELECT d.*, r.name rep FROM doctors d LEFT JOIN reps r ON r.id=d.rep_id ORDER BY d.name'),
    shops: () => db.all('SELECT * FROM shops ORDER BY name'),
    medicines: () => db.all('SELECT * FROM medicines ORDER BY name'),
    assignments: async () => [
      ...(await db.all('SELECT d.name doctor, m.name medicine, a.target_qty, a.start_date FROM doctor_medicines a JOIN doctors d ON d.id=a.doctor_id JOIN medicines m ON m.id=a.medicine_id WHERE a.end_date IS NULL ORDER BY d.name, m.name')),
      ...(await db.all('SELECT d.name doctor, s.name shop, a.start_date FROM doctor_shops a JOIN doctors d ON d.id=a.doctor_id JOIN shops s ON s.id=a.shop_id WHERE a.end_date IS NULL ORDER BY d.name, s.name')),
    ],
    bills: (r) => { const p = narrowed(r); return db.all(`SELECT b.bill_no, b.bill_date, s.name shop, s.code shop_code, s.city, s.area, m.name medicine, m.code medicine_code, m.company, m.company_code, l.batch, l.expiry, l.qty, l.free, l.scheme, l.mrp, l.rate, l.discount_pct, l.net_rate, l.gst_pct, l.amount,
        CASE l.status WHEN 'counter' THEN 'OTC' ELSE (SELECT d.name FROM credits c JOIN doctors d ON d.id=c.doctor_id WHERE c.line_id=l.id AND (SELECT COUNT(*) FROM credits z WHERE z.line_id=l.id)=1) END doctor
      FROM bill_lines l JOIN bills b ON b.id=l.bill_id JOIN shops s ON s.id=b.shop_id JOIN medicines m ON m.id=l.medicine_id WHERE 1=1${p.sql} ORDER BY b.bill_date DESC, b.bill_no, l.pos`, p.args); },
  };
  const dataSheet = async (kind, r) => ({ name: KINDS[kind].label, columns: KINDS[kind].fields.map((f) => ({ key: f.key, label: f.label, type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text' })), rows: await DATA[kind](r) });
  api.get('/excel/data/:kind', async (c) => { const kind = c.req.param('kind'); if (!Object.hasOwn(DATA, kind)) throw new HttpError(404, 'No such list.'); return send(c, await workbook([await dataSheet(kind, filters(c))]), `${KINDS[kind].label} ${today()}`); });
  api.get('/excel/backup', async (c) => {
    ownerOnly(c);
    const sheets = [];
    for (const kind of ['doctors', 'shops', 'medicines', 'assignments', 'bills']) sheets.push(await dataSheet(kind, {}));
    const pay = await db.all('SELECT p.*, s.name shop, r.name rep FROM payments p LEFT JOIN shops s ON s.id=p.shop_id LEFT JOIN reps r ON r.id=p.rep_id ORDER BY p.pay_date');
    sheets.push({ name: 'Payments', columns: [['pay_date', 'Date', 'date'], ['direction', 'In or out'], ['shop', 'Shop'], ['rep', 'Rep'], ['amount', 'Amount', 'money'], ['mode', 'Mode'], ['category', 'Category'], ['ref', 'Reference'], ['note', 'Note']].map(([key, label, type]) => ({ key, label, type })), rows: pay });
    return send(c, await workbook(sheets), `Ramnova backup ${today()}`);
  });

  /* ---------- settings ---------- */
  api.patch('/settings', async (c) => { ownerOnly(c); const b = read.text((await c.req.json()).business, 'Business name'); if (!b) throw bad('Enter the business name.'); await db.batch([saveSetting('business', b)]); return c.json({ ok: true }); });
  api.post('/password', async (c) => {
    notInDemo();
    const { current, next } = await c.req.json();
    const me = c.get('user');
    const row = await db.get('SELECT pass_hash FROM users WHERE id=?', [me.id]);
    if (!(await checkPassword(String(current ?? ''), row.pass_hash))) throw bad('Your current password isn’t right.');
    if (String(next ?? '').length < 8) throw bad('The new password needs at least 8 characters.');
    await db.batch([update('users', me.id, { pass_hash: await hashPassword(next) }), { sql: 'DELETE FROM sessions WHERE user_id=? AND token_hash<>?', args: [me.id, me.token_hash] }]);
    return c.json({ ok: true });
  });
  api.get('/users', async (c) => { notInDemo(); ownerOnly(c); return c.json(await db.all('SELECT id, name, email, role, created_at FROM users ORDER BY created_at')); });
  api.post('/users', async (c) => { notInDemo(); ownerOnly(c); const b = await c.req.json(); const u = await createUser(db, b, b.role === 'owner' ? 'owner' : 'staff'); return c.json({ id: u.id }); });
  api.delete('/users/:id', async (c) => { notInDemo(); ownerOnly(c); if (c.req.param('id') === c.get('user').id) throw bad('You can’t remove yourself.'); await db.batch([{ sql: 'DELETE FROM sessions WHERE user_id=?', args: [c.req.param('id')] }, { sql: 'DELETE FROM users WHERE id=?', args: [c.req.param('id')] }]); return c.json({ ok: true }); });

  return api;
}
