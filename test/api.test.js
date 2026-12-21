import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { Hono } from 'hono';
import { createApi } from '../server/api.js';
import { openDb } from '../server/db.js';
import { readWorkbook } from '../shared/workbook.js';

let db, app, dir, cookie = '';
const call = async (method, path, body, opts = {}) => {
  const res = await app.request(`http://localhost/api${path}`, { method, headers: { 'content-type': 'application/json', cookie: opts.cookie ?? cookie, ...opts.headers }, body: body && JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set && !opts.cookie) cookie = set.split(';')[0];
  return { status: res.status, data: res.headers.get('content-type')?.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), set };
};
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const make = async (kind, body) => (await ok('POST', `/${kind}`, body)).id;
const line = (medicine_id, qty, over) => ({ medicine_id, qty, rate: 100, gst_pct: 0, ...over });
const bill = async (bill_no, shop_id, lines, bill_date = '2026-12-10') => (await ok('POST', '/bills', { bill_no, bill_date, shop_id, lines })).id;

before(async () => { dir = mkdtempSync(join(tmpdir(), 'rxtrail-')); db = await openDb(`file:${join(dir, 't.db')}`); app = new Hono().route('/api', createApi(db)); });
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

let A, B, shop1, shop2, X, Y;
test('first run creates the owner once, and everything else needs a sign-in', async () => {
  assert.equal((await call('GET', '/doctors')).status, 401);
  assert.equal((await ok('GET', '/me')).firstRun, true);
  assert.equal((await call('POST', '/setup', { name: 'O', email: 'o@example.test', password: 'short' })).status, 400);
  const r = await call('POST', '/setup', { name: 'Owner', email: 'o@example.test', password: 'test-only-pass', business: 'Test Agency' });
  assert.equal(r.status, 200); assert.match(r.set, /HttpOnly/i);
  assert.equal((await call('POST', '/setup', { name: 'X', email: 'x@example.test', password: 'test-only-pass' })).status, 409);
  assert.equal((await call('POST', '/login', { email: 'o@example.test', password: 'wrong' }, { cookie: 'a=b' })).status, 401);
  assert.equal((await call('POST', '/reps', { name: 'Evil' }, { headers: { origin: 'https://elsewhere.example' } })).status, 403);
});
test('assign, link, bill: the line is credited by itself', async () => {
  [A, B] = [await make('doctors', { name: 'Dr A' }), await make('doctors', { name: 'Dr B' })];
  [shop1, shop2] = [await make('shops', { name: 'Shop One', opening_balance: 500 }), await make('shops', { name: 'Shop Two' })];
  [X, Y] = [await make('medicines', { name: 'Med X', rate: 100, rep_pct: 2, gst_pct: 5 }), await make('medicines', { name: 'Med Y', rate: 100 })];
  await ok('PUT', `/doctors/${A}/links`, { medicines: [{ id: X, target_qty: 20 }], shops: [{ id: shop1 }] });
  const b = await ok('GET', `/bills/${await bill('1', shop1, [line(X, 10), line(Y, 5)])}`);
  assert.deepEqual(b.lines.map((l) => [l.status, l.reason, l.credits[0]?.name]), [['matched', null, 'Dr A'], ['none', 'medicine_not_assigned', undefined]]);
  assert.equal(b.total, 1500);
  assert.equal((await call('POST', '/bills', { bill_no: '1', bill_date: '2026-12-10', shop_id: shop1, lines: [line(X, 1)] })).status, 409);
});
test('assigning later picks up bills already entered', async () => {
  const r = await ok('PUT', `/doctors/${A}/links`, { medicines: [{ id: X, target_qty: 20 }, { id: Y }] });
  assert.equal(r.changed, 1);
});
test('two doctors who both fit: waits for a person, can be split, and a rule settles the rest', async () => {
  await bill('2', shop1, [line(X, 8)]); await bill('3', shop1, [line(X, 6)]);
  await ok('PUT', `/doctors/${B}/links`, { medicines: [{ id: X }], shops: [{ id: shop1 }] });
  const review = await ok('GET', '/review');
  assert.deepEqual([review.total.lines, review.groups.length, review.groups[0].candidates.filter((c) => c.medicine && c.shop).length], [3, 1, 2]);
  const lines = await ok('GET', `/review/lines?medicine=${X}&shop=${shop1}`);
  const l8 = lines.find((l) => l.qty === 8);
  assert.equal((await call('POST', '/lines/settle', { line_ids: [l8.id], action: 'credit', shares: [{ doctor_id: A, qty: 5 }, { doctor_id: B, qty: 4 }] })).status, 400);
  await ok('POST', '/lines/settle', { line_ids: [l8.id], action: 'credit', shares: [{ doctor_id: A, qty: 5 }, { doctor_id: B, qty: 3 }] });
  await ok('POST', '/review/always', { medicine_id: X, shop_id: shop1, doctor_id: B });
  assert.equal((await ok('GET', '/badge')).review, 0);
  const docB = await ok('GET', `/doctors/${B}`);
  assert.equal(docB.cells[0].qty, 10 + 6 + 3, 'the hand-made split survives');
});
test('stopping an assignment keeps the past; erasing removes it', async () => {
  const sum = async () => (await ok('GET', `/doctors/${B}`)).cells.reduce((t, c) => t + c.qty, 0);
  await ok('PUT', `/doctors/${B}/links`, { medicines: [] });
  assert.equal(await sum(), 19);
  await ok('PUT', `/doctors/${B}/links`, { medicines: [], erase: true });
  assert.equal(await sum(), 3, 'only the hand-made share is left');
  assert.equal((await ok('GET', `/doctors/${A}`)).cells.find((c) => c.medicine_id === X).qty, 10 + 6 + 5, 'the others go back to the one doctor who fits');
});
test('editing a bill keeps hand-made choices when the item is unchanged', async () => {
  const id = await bill('4', shop2, [line(X, 10, { doctor_id: A }), line(Y, 1)]);
  const b = await ok('GET', `/bills/${id}`);
  assert.deepEqual(b.lines.map((l) => l.status), ['matched', 'none']);
  await ok('PUT', `/bills/${id}`, { ...b, lines: [{ ...b.lines[0], qty: 12 }] });
  const after = await ok('GET', `/bills/${id}`);
  assert.deepEqual([after.lines.length, after.lines[0].credits[0].qty, after.total], [1, 12, 1200]);
});
test('import: check first, save once, skip repeats, join spellings, undo', async () => {
  const records = [
    { row: 2, bill_no: 'I1', bill_date: '2026-12-11', shop: 'SHOP ONE', medicine: 'MED X <Net>', qty: 10, rate: 100, gst_pct: 5, amount: 1050 },
    { row: 3, bill_no: 'I1', bill_date: '2026-12-11', shop: 'SHOP ONE', medicine: 'Med Z', qty: 1, rate: 10, amount: 10, doctor: 'OTC' },
    { row: 4, bill_no: 'I2', bill_date: '2026-12-11', shop: 'New Shop', medicine: 'Med X', qty: 3, rate: 100, amount: 300, doctor: 'dr. b' },
    { row: 5, bill_no: 'I3', bill_date: '2026-12-11', shop: 'New Shop', medicine: 'Med X', qty: 2, doctor: 'Dr Nobody' },
  ];
  const dry = await ok('POST', '/import', { kind: 'bills', records, dryRun: true });
  assert.deepEqual([dry.added, dry.newShops, dry.newMedicines, dry.unknownDoctors], [3, ['New Shop'], ['Med Z'], ['Dr Nobody']]);
  assert.equal((await ok('GET', '/bills')).length, 4, 'checking saves nothing');
  const done = await ok('POST', '/import', { kind: 'bills', records, filename: 't.xlsx' });
  assert.deepEqual(done.outcome, { matched: 2, counter: 1, none: 1 });
  const again = await ok('POST', '/import', { kind: 'bills', records });
  assert.deepEqual([again.added, again.skipped], [0, 3]);
  const i3 = (await ok('GET', '/bills')).find((b) => b.bill_no === 'I3');
  assert.equal(i3.total, 210, 'a missing rate comes from the medicine, with its GST');
  await ok('DELETE', `/imports/${done.importId}`);
  assert.equal((await ok('GET', '/bills')).length, 4);
});
test('assignment import adds doctor, medicine, shop and target together', async () => {
  const r = await ok('POST', '/import', { kind: 'assignments', records: [{ row: 2, doctor: 'Dr C', medicine: 'Med Y', target_qty: 15, shop: 'Shop Two' }, { row: 3, doctor: 'Dr C', medicine: 'Med X' }] });
  assert.deepEqual([r.added, r.newDoctors], [3, ['Dr C']]);
});
test('billing software codes: a renamed shop still matches, taxable value gets GST, returns subtract', async () => {
  const sheet = (shop, rows) => rows.map(([bill_type, bill_no, medicine, qty, taxable], i) => ({ row: i + 2, bill_type, bill_no: `${bill_type}-${bill_no}`, bill_date: '2026-12-14', shop_code: '9001', shop, medicine_code: '501', medicine, qty, taxable }));
  await ok('POST', '/import', { kind: 'bills', records: sheet('CODE TEST MEDICAL', [['SB', 1, 'CODE TEST TAB', 10, 1000]]) });
  const r = await ok('POST', '/import', { kind: 'bills', records: sheet('Code-Test Medical Hall (new name)', [['SB', 2, 'Code Test Tablet renamed', 4, 400], ['SR', 3, 'Code Test Tablet renamed', -2, -200]]) });
  assert.deepEqual([r.newShops, r.newMedicines], [[], []], 'matched by code, not by name');
  const shop = (await ok('GET', '/shops')).find((s) => s.code === '9001');
  const detail = await ok('GET', `/shops/${shop.id}`);
  assert.equal(detail.bills.length, 3);
  assert.equal(detail.bills.reduce((t, b) => t + b.total, 0), 1000 + 400 - 200, 'the sheet’s taxable value as it is, return subtracted');
  for (const b of detail.bills) await ok('DELETE', `/bills/${b.id}`);
});

test('a sheet with a Doctor column teaches links and rules; the billing export then finds medicines without pack size', async () => {
  await ok('POST', '/import', { kind: 'doctors', records: [{ row: 2, name: 'Dr Learn A' }, { row: 3, name: 'Dr Learn B' }] });
  await ok('POST', '/import', { kind: 'assignments', records: [{ row: 2, doctor: 'Dr Learn A', medicine: 'LEARNOCEF 300MG TAB 10T' }] });
  const taught = [['L1', 'Learn Shop One', 'Dr Learn A'], ['L2', 'Learn Shop One', 'Dr Learn A'], ['L3', 'Learn Shop Two', 'Dr Learn B'], ['L4', 'Learn Shop Two', 'Dr Learn A']]
    .map(([bill_no, shop, doctor], i) => ({ row: i + 2, bill_no, bill_date: '2026-11-20', shop, medicine: 'LEARNOCEF 300MG TAB', qty: 10, amount: 100, doctor }));
  const dry = await ok('POST', '/import', { kind: 'bills', records: taught, options: { learn: true }, dryRun: true });
  assert.deepEqual([dry.newMedicines, dry.learned], [[], { medicines: 1, shops: 3, rules: 1 }], 'the pack-less name found the medicine; B gets it, A and B get their shops; only Shop One is always A');
  await ok('POST', '/import', { kind: 'bills', records: taught, options: { learn: true } });
  const next = await ok('POST', '/import', { kind: 'bills', records: [
    { row: 2, bill_no: 'L5', bill_date: '2026-12-02', shop: 'Learn Shop One', medicine: 'Learnocef 300mg Tab', qty: 5, amount: 50 },
    { row: 3, bill_no: 'L6', bill_date: '2026-12-02', shop: 'Learn Shop Two', medicine: 'Learnocef 300mg Tab', qty: 5, amount: 50 }] });
  assert.deepEqual(next.outcome, { matched: 1, review: 1 }, 'Shop One goes to A by the rule; Shop Two had both doctors, so it waits for a decision');
  for (const b of (await ok('GET', '/bills')).filter((x) => /^L\d$/.test(x.bill_no))) await ok('DELETE', `/bills/${b.id}`);
});

test('money owed is opening balance plus bills less receipts', async () => {
  await ok('POST', '/payments', { pay_date: '2026-12-12', direction: 'in', shop_id: shop1, amount: 1000 });
  assert.equal((await ok('GET', `/shops/${shop1}`)).shop.outstanding, 500 + 1500 + 800 + 600 - 1000);
});
test('every report runs, agrees with the bills, and downloads as Excel', async () => {
  const billed = (await ok('GET', '/bills')).reduce((t, b) => t + b.total, 0);
  for (const { key } of await ok('GET', '/reports')) {
    const r = await ok('GET', `/reports/${key}?from=2026-04-01&to=2027-03-31`);
    if (['medicines', 'shops', 'areas', 'lines'].includes(key)) assert.equal(r.totals.amount, billed, key);
    const { sheets } = readWorkbook(XLSX, await ok('GET', `/excel/report/${key}`), 'r.xlsx');
    assert.equal(sheets[0].rows.length, 1 + r.rows.length + (r.rows.length ? 1 : 0), key);
  }
  for (const k of ['doctors', 'shops', 'medicines', 'assignments', 'bills']) assert.ok((await ok('GET', `/excel/data/${k}`)).length > 1000);
  assert.equal(readWorkbook(XLSX, await ok('GET', '/excel/backup'), 'b.xlsx').sheets.length, 6);
});
test('records with history cannot be deleted; staff cannot delete or manage users', async () => {
  assert.equal((await call('DELETE', `/shops/${shop1}`)).status, 409);
  assert.equal((await call('POST', '/shops', { name: 'shop  one.' })).status, 409);
  await ok('POST', '/users', { name: 'Staff', email: 's@example.test', password: 'test-only-pass', role: 'staff' });
  const staff = (await call('POST', '/login', { email: 's@example.test', password: 'test-only-pass' }, { cookie: 'a=b' })).set.split(';')[0];
  const spare = await make('shops', { name: 'Spare' });
  assert.equal((await call('DELETE', `/shops/${spare}`, undefined, { cookie: staff })).status, 403);
  assert.equal((await call('GET', '/users', undefined, { cookie: staff })).status, 403);
  assert.equal((await call('GET', '/doctors', undefined, { cookie: staff })).status, 200);
});

test('nothing is left behind by deletes, with or without foreign keys', async () => {
  const orphans = await db.get(`SELECT
    (SELECT COUNT(*) FROM credits WHERE line_id NOT IN (SELECT id FROM bill_lines)) +
    (SELECT COUNT(*) FROM credits WHERE doctor_id NOT IN (SELECT id FROM doctors)) +
    (SELECT COUNT(*) FROM bill_lines WHERE bill_id NOT IN (SELECT id FROM bills)) +
    (SELECT COUNT(*) FROM doctor_medicines WHERE doctor_id NOT IN (SELECT id FROM doctors) OR medicine_id NOT IN (SELECT id FROM medicines)) +
    (SELECT COUNT(*) FROM doctor_shops WHERE doctor_id NOT IN (SELECT id FROM doctors) OR shop_id NOT IN (SELECT id FROM shops)) +
    (SELECT COUNT(*) FROM tie_rules WHERE doctor_id NOT IN (SELECT id FROM doctors)) +
    (SELECT COUNT(*) FROM doctors WHERE rep_id IS NOT NULL AND rep_id NOT IN (SELECT id FROM reps)) n`);
  const doctor = await make('doctors', { name: 'Dr Temp' });
  const rep = await make('reps', { name: 'Temp Rep' });
  await ok('PATCH', `/doctors/${doctor}`, { rep_id: rep });
  await ok('PUT', `/doctors/${doctor}/links`, { medicines: [{ id: X }], shops: [{ id: shop2 }] });
  await ok('DELETE', `/reps/${rep}`);
  await ok('DELETE', `/bills/${(await ok('GET', '/bills')).find((b) => b.bill_no === '4').id}`);
  const after = await db.get(`SELECT (SELECT COUNT(*) FROM credits WHERE line_id NOT IN (SELECT id FROM bill_lines)) + (SELECT COUNT(*) FROM bill_lines WHERE bill_id NOT IN (SELECT id FROM bills)) + (SELECT COUNT(*) FROM doctors WHERE rep_id IS NOT NULL AND rep_id NOT IN (SELECT id FROM reps)) n`);
  await ok('PUT', `/doctors/${doctor}/links`, { medicines: [], shops: [], erase: true });
  await ok('DELETE', `/doctors/${doctor}`);
  assert.deepEqual([orphans.n, after.n], [0, 0]);
  assert.equal((await db.get('SELECT COUNT(*) n FROM doctor_medicines WHERE doctor_id=?', [doctor])).n, 0);
});

test('re-importing an edited list finds records by code, so a rename updates instead of duplicating', async () => {
  await ok('POST', '/import', { kind: 'shops', records: [{ row: 2, name: 'Rename Me Medical', code: 'R-77', area: 'Old Area' }] });
  const r = await ok('POST', '/import', { kind: 'shops', records: [{ row: 2, name: 'Renamed Medical Hall', code: 'R-77', area: 'New Area' }] });
  assert.deepEqual([r.added, r.updated], [0, 1]);
  const shop = (await ok('GET', '/shops')).find((s) => s.code === 'R-77');
  assert.deepEqual([shop.name, shop.area], ['Renamed Medical Hall', 'New Area']);
  await ok('DELETE', `/shops/${shop.id}`);
});

test('the month-by-month report adds up to the bills', async () => {
  const r = await ok('GET', '/reports/months');
  const billed = (await ok('GET', '/bills')).reduce((t, b) => t + b.total, 0);
  assert.equal(r.totals.amount, Math.round(billed * 100) / 100);
  for (const m of r.rows) assert.equal(Math.round((m.traced + m.review + m.none + m.counter) * 100) / 100, m.amount, m.name);
});
