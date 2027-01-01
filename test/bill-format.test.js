import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { Hono } from 'hono';
import { createApi } from '../server/api.js';
import { openDb } from '../server/db.js';
import { autoMap, readRows } from '../shared/sheets.js';
import { readWorkbook } from '../shared/workbook.js';

// Importing the billing export that has addresses and schemes, from reading the sheet to filtering the result. All rows are made up.
let db, app, dir, cookie = '';
const call = async (method, path, body) => {
  const res = await app.request(`http://localhost/api${path}`, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) });
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, 200, JSON.stringify(data)); return data;
};
const load = (rows, over = {}) => call('POST', '/import', { kind: 'bills', records: readRows('bills', rows, autoMap('bills', rows[0]), 0).records, filename: 'x.xlsx', ...over });
const sum = (bills) => Math.round(bills.reduce((t, b) => t + b.total, 0) * 100) / 100;

const OLD = [ // last month's layout: a type column, no address, scheme or discount
  ['VTYPE', 'VNO', 'VDT', 'ACNO', 'CUST_NAME', 'ITEMC', 'ITEM_NAME', 'QTY', 'PTR', 'TAXABLE'],
  ['SB', 501, 46357, null, 'TWIN MEDICAL', 1, 'TESTOCEF TAB', 10, 100, 855],
  ['SB', 502, 46358, null, 'TWIN MEDICAL', 1, 'TESTOCEF TAB', 20, 100, 1710],
  ['SR', 501, 46360, null, 'TWIN MEDICAL', 1, 'TESTOCEF TAB', 2, 100, 171],
];
const NEW = [
  ['COMPCODE', 'VNO', 'VDT', 'ACNO', 'CUST_NAME', 'CITY', 'AREA', 'ITEMC', 'ITEM_NAME', 'QTY', 'FQTY', 'SCH', 'BATCH', 'EXPIRY', 'MRP', 'PTR', 'DIS', 'PER UNIT RATE', 'TAXABLE'],
  [128, 501, 46357, 11, 'TWIN MEDICAL', 'ALPHA', 'EAST', 1, 'TESTOCEF TAB', 10, 0, '9+1', 'B1', '05/27', 120, 100, 5, 85.5, 855],
  [128, 502, 46358, 22, 'TWIN MEDICAL', 'ALPHA', 'WEST', 1, 'TESTOCEF TAB', 20, 0, '9+1', 'B1', '05/27', 120, 100, 5, 85.5, 1710],
  [128, 501, 46360, 11, 'TWIN MEDICAL', 'ALPHA', 'EAST', 1, 'TESTOCEF TAB', 2, 0, '9+1', 'B1', '05/27', 120, 100, 5, -85.5, -171],
  [128, 503, 46361, 33, 'BETA STORE', 'BETA', 'EAST', 2, 'TESTOVIT TAB', 5, 0, '', 'B2', '06/27', 60, 50, 0, 50, 250],
  [129, 504, 46362, 44, 'NO ADDRESS', '', '', 3, 'OTHERMED TAB', 1, 0, '2+1', 'B3', '06/27', 60, 30, 0, 20, 20],
];
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rxtrail-fmt-')); db = await openDb(`file:${join(dir, 't.db')}`); app = new Hono().route('/api', createApi(db));
  await call('POST', '/setup', { name: 'O', email: 'o@example.test', password: 'test-only-pass' });
});
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

test('bills already entered from the older layout are not counted twice, and gain what the new one adds', async () => {
  await load(OLD);
  const dr = await call('POST', '/doctors', { name: 'Dr Kept' });
  const first = (await call('GET', '/bills')).find((b) => b.bill_no === 'SB-501' || b.bill_no === '501');
  const lineId = (await call('GET', `/bills/${first.id}`)).lines[0].id;
  await call('POST', '/lines/settle', { line_ids: [lineId], action: 'credit', shares: [{ doctor_id: dr.id }] });

  const dry = await load(NEW, { dryRun: true });
  assert.deepEqual([dry.added, dry.skipped, dry.detailed, dry.addressed], [2, 3, 3, 1]);
  assert.deepEqual(dry.split, [{ name: 'TWIN MEDICAL', codes: ['11', '22'], as: 'TWIN MEDICAL [22]' }]);
  assert.equal((await call('GET', '/shops')).length, 1, 'checking saves nothing');
  await load(NEW);

  const bills = await call('GET', '/bills');
  assert.deepEqual([bills.length, sum(bills)], [5, 855 + 1710 - 171 + 250 + 20]);
  assert.equal(bills.find((b) => b.bill_no === '502').shop, 'TWIN MEDICAL [22]', 'moved to the shop it really belongs to');
  const kept = await call('GET', `/bills/${first.id}`);
  const [l] = kept.lines;
  assert.deepEqual([l.scheme, l.discount_pct, l.net_rate, l.batch, l.amount, l.credits[0].name], ['9+1', 5, 85.5, 'B1', 855, 'Dr Kept']);
  const again = await load(NEW);
  assert.deepEqual([again.added, again.skipped, again.detailed, again.addressed, again.split], [0, 5, 0, 0, []], 'a second import changes nothing');
});
test('an address typed in by hand survives the next import; a city saved as the area gives way to the real area', async () => {
  const shops = await call('GET', '/shops');
  const beta = shops.find((s) => s.name === 'BETA STORE'), twin = shops.find((s) => s.code === '11');
  await call('PATCH', `/shops/${beta.id}`, { area: 'My own words' });
  await call('PATCH', `/shops/${twin.id}`, { city: '', area: 'Alpha' });
  await load(NEW);
  const after = await call('GET', '/shops');
  assert.equal(after.find((s) => s.id === beta.id).area, 'My own words');
  assert.deepEqual([after.find((s) => s.id === twin.id).city, after.find((s) => s.id === twin.id).area], ['ALPHA', 'EAST']);
  await call('PATCH', `/shops/${beta.id}`, { area: 'EAST' });
});
test('filters narrow the bills, every report and the Excel download the same way', async () => {
  const shop = (await call('GET', '/shops')).find((s) => s.code === '11').id;
  const cases = [['city=alpha', 2394], ['area=EAST', 934], ['city=ALPHA&area=EAST', 684], ['city=-', 20], [`shop=${shop}`, 684], ['scheme=9%2B1', 2394], ['scheme=-', 250], ['type=returns', -171], ['type=sales', 2835], ['company=Company%20129', 20], ['city=Nowhere', 0]];
  for (const [q, want] of cases) {
    assert.equal(sum(await call('GET', `/bills?${q}`)), want, `bills ${q}`);
    for (const r of ['shops', 'areas', 'cities', 'schemes', 'medicines', 'months', 'lines']) assert.equal((await call('GET', `/reports/${r}?${q}`)).totals.amount, want, `${r} ${q}`);
  }
  for (const { key } of await call('GET', '/reports')) await call('GET', `/reports/${key}?city=ALPHA&scheme=9%2B1&type=sales&from=2026-12-01&to=2026-12-31`);
  const { sheets } = readWorkbook(XLSX, await call('GET', '/excel/data/bills?city=BETA'), 'b.xlsx');
  assert.equal(sheets[0].rows.length, 2);
  const o = await call('GET', '/options');
  assert.deepEqual([o.schemes, o.companies], [['2+1', '9+1'], ['Company 128', 'Company 129']]);
});
test('editing an imported bill keeps the billed price until the price itself is changed', async () => {
  const id = (await call('GET', '/bills?city=BETA'))[0].id;
  const twin = (await call('GET', '/bills')).find((b) => b.bill_no === '502').id;
  for (const [bill, total] of [[id, 250], [twin, 1710]]) { const b = await call('GET', `/bills/${bill}`); await call('PUT', `/bills/${bill}`, b); assert.equal((await call('GET', `/bills/${bill}`)).total, total); }
  const b = await call('GET', `/bills/${twin}`);
  await call('PUT', `/bills/${twin}`, { ...b, lines: [{ ...b.lines[0], qty: 10 }] });
  assert.deepEqual([(await call('GET', `/bills/${twin}`)).total, (await call('GET', `/bills/${twin}`)).lines[0].net_rate], [855, 85.5]);
  await call('PUT', `/bills/${twin}`, { ...b, lines: [{ ...b.lines[0], qty: 10, scheme: '' }] });
  assert.equal((await call('GET', `/bills/${twin}`)).total, 950, 'without the scheme: 10 × 100 less 5%');
  await call('PUT', `/bills/${twin}`, b);
});
test('a downloaded bills sheet imports back without changing anything', async () => {
  const rows = readWorkbook(XLSX, await call('GET', '/excel/data/bills'), 'b.xlsx').sheets[0].rows;
  const before = sum(await call('GET', '/bills'));
  const r = await load(rows, { options: { duplicates: 'replace' } });
  assert.deepEqual([r.added, r.updated], [0, 5]);
  const bills = await call('GET', '/bills');
  assert.deepEqual([bills.length, sum(bills)], [5, before]);
});
