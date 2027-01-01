import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { KINDS, autoMap, findHeaderRow, parseDate, parseNumber, readRows } from '../shared/sheets.js';
import { template } from '../server/excel.js';
import { readWorkbook } from '../shared/workbook.js';

test('dates are read day first', () => {
  const cases = { '05/04/2026': '2026-04-05', '5-4-26': '2026-04-05', '05-Apr-2026': '2026-04-05', '5 April 26': '2026-04-05', '2026-04-05': '2026-04-05', '31/12/2026 10:30': '2026-12-31', '31/02/2026': null, '13/13/2026': null, soon: null };
  for (const [input, want] of Object.entries(cases)) assert.equal(parseDate(input), want, input);
  assert.equal(parseDate(46117), '2026-04-05');
  assert.equal(parseDate(46117.75), '2026-04-05', 'a time of day does not move the date');
});
test('numbers are read the way billing software prints them', () => {
  const cases = [['₹1,20,000.50', 120000.5], ['5%', 5], ['(250)', -250], ['-12', -12], ['Rs. 99', 99], ['', null], ['-', null], [7, 7]];
  for (const [input, want] of cases) assert.equal(parseNumber(input), want, String(input));
  assert.ok(Number.isNaN(parseNumber('ten')));
  assert.ok(Number.isNaN(parseNumber('2+1')), 'a scheme like 2+1 is not a number');
});

const grouped = [
  ['SOME DRUG AGENCY'], ['Sale register 01/12/2026 to 10/12/2026'], [],
  ['Invoice No', 'Invoice Date', 'Party Name', 'Item Name', 'Qty', 'Free Qty', 'TR', 'Disc %', 'GST %', 'Net Amount', 'Prescriber'],
  ['SB/1', '01/12/2026', 'R.K. MEDICAL HALL', 'X TAB 10T <Net>', 30, 3, 100, 0, 5, 3150, 'OTC'],
  ['', '', '', 'Y CAP 10C', 10, 0, 50, 10, 5, '', ''],
  ['', '', 'Total', '', 40, 3, '', '', '', 3622.5, ''],
  ['SB/2', '02/12/2026', 'CITY MEDICAL', 'X TAB 10T', 'ten', 0, 100, 0, 5, 1050, ''],
  ['SB/3', '', 'CITY MEDICAL', 'X TAB 10T', 10, 0, 100, 0, 5, 1050, ''],
  ['Grand Total', '', '', '', 50, 3, '', '', '', 4672.5, ''],
];
test('reads a software export: title rows, other headings, blanks filled down, totals ignored, problems listed', () => {
  const head = findHeaderRow('bills', grouped);
  assert.equal(head, 3);
  const map = autoMap('bills', grouped[head]);
  assert.deepEqual([map.bill_no, map.bill_date, map.shop, map.medicine, map.qty, map.free, map.rate, map.amount, map.doctor], [0, 1, 2, 3, 4, 5, 6, 9, 10]);
  const { records, problems } = readRows('bills', grouped, map, head);
  assert.equal(records.length, 2);
  assert.deepEqual([records[1].bill_no, records[1].bill_date, records[1].shop, records[1].amount], ['SB/1', '2026-12-01', 'R.K. MEDICAL HALL', 472.5]);
  assert.equal(records[0].medicine, 'X TAB 10T');
  assert.deepEqual(problems.map((p) => p.row), [8, 9]);
  assert.match(problems[0].message, /"ten" is not a number/);
  assert.match(problems[1].message, /Bill Date is missing/, 'a new bill never borrows the date of the bill above');
});
test('a bill heading row followed by its medicines', () => {
  const rows = [['Bill No', 'Date', 'Shop', 'Medicine', 'Qty', 'Rate'], ['A1', '01/12/2026', 'City', '', '', ''], ['', '', '', 'X', 5, 10], ['', '', '', 'Y', 6, 10], ['A2', '02/12/2026', 'Town', '', '', ''], ['', '', '', 'X', 7, 10]];
  const { records, problems } = readRows('bills', rows, autoMap('bills', rows[0]), 0);
  assert.equal(problems.length, 0);
  assert.deepEqual(records.map((r) => [r.bill_no, r.shop, r.qty]), [['A1', 'City', 5], ['A1', 'City', 6], ['A2', 'Town', 7]]);
});
test('a medicine called "Total ..." is not mistaken for a total row when it has a full bill row', () => {
  const rows = [['Product Name', 'STOKIST', 'Company'], ['1 AL 5 TABLETS 1X10T', 'AGENCY', 'FDC SELECT']];
  const map = autoMap('medicines', rows[0]);
  assert.deepEqual(map, { name: 0, company: 2 });
});
test('every downloadable format reads back with every column recognised', async () => {
  for (const kind of Object.keys(KINDS)) {
    const { sheets } = readWorkbook(XLSX, await template(kind), 'x.xlsx');
    const rows = sheets[0].rows;
    const map = autoMap(kind, rows[0]);
    assert.equal(Object.keys(map).length, KINDS[kind].fields.length, kind);
    assert.deepEqual(readRows(kind, rows, map, 0).problems, [], kind);
  }
});
test('CSV dates stay day first and bill numbers keep leading zeros', () => {
  const csv = new TextEncoder().encode('Bill No,Bill Date,Shop,Medicine,Qty,Amount\n00041,05/04/2026,City,X,10,"1,050.00"\n');
  const { rows } = readWorkbook(XLSX, csv, 'a.csv').sheets[0];
  const { records } = readRows('bills', rows, autoMap('bills', rows[0]), 0);
  assert.deepEqual([records[0].bill_no, records[0].bill_date, records[0].qty, records[0].amount], ['00041', '2026-04-05', 10, 1050]);
});

// Laid out like the "company wise bill no wise sale" export from the billing software (made-up rows).
const softwareExport = [
  ['SOME DRUG AGENCY A-0'], ['HOSPITAL ROAD'], ['COMPANY WISE BILLNO  WISE SALE DEATILS'], ['From : 01-Dec-26  Upto : 21-Dec-26'],
  ['COMPCODE', 'TRNTYPE', 'VTYPE', 'VNO', 'VDT', 'ACNO', 'CUST_NAME', 'ITEMC', 'ITEM_NAME', 'QTY', 'FQTY', 'SCH', 'BATCH', 'EXPIRY', 'MRP', 'PTR', 'TAXABLE'],
  [128, 'SB', 'SB', 17439, 46357, 8137, 'CITY MEDICAL', 2171, 'TESTOCEF 300MG TAB', 20, 2, null, 'B1', '07/28', 375, 285.72, 4885.85],
  [128, 'SB', 'SB', 17439, 46357, 8137, 'CITY MEDICAL', 2446, 'TESTOVIT TAB 10T', 10, 0, null, 'B2', '12/27', 320, 243.83, 2084.78],
  [128, 'SR', 'SR', 17439, 46360, 8137, 'CITY MEDICAL', 2171, 'TESTOCEF 300MG TAB', 5, 0, null, 'B1', '07/28', 375, 285.72, 1221.46],
  [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 8192.09],
  [], ['Print Date & Time : 21-Dec-26  12:42:54'],
];
test('reads the billing software export: codes, Excel dates, taxable value, returns and the total row', () => {
  const head = findHeaderRow('bills', softwareExport);
  assert.equal(head, 4);
  const map = autoMap('bills', softwareExport[head]);
  assert.deepEqual([map.bill_type, map.bill_no, map.bill_date, map.shop_code, map.shop, map.medicine_code, map.medicine, map.qty, map.free, map.batch, map.expiry, map.mrp, map.rate, map.taxable], [1, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16]);
  const { records, problems } = readRows('bills', softwareExport, map, head);
  assert.deepEqual(problems, []);
  assert.equal(records.length, 3, 'the total row and the print line are ignored');
  assert.deepEqual([records[0].bill_no, records[0].bill_date, records[0].shop_code, records[0].medicine_code, records[0].taxable, records[0].amount], ['17439', '2026-12-01', '8137', '2171', 4885.85, 4885.85]);
  assert.deepEqual([records[2].bill_no, records[2].qty, records[2].amount], ['SR-17439', -5, -1221.46], 'a sales return is negative and kept apart from the sale with the same number');
});

test('medicine names match without pack size, never across strengths; doctor names lose the field after the gap', async () => {
  const { baseKey, firstField } = await import('../shared/text.js');
  assert.equal(baseKey('DEMOLIV 300MG TAB'), baseKey('DEMOLIV 300MG TAB 10T'));
  assert.equal(baseKey('FAUXGLIM-3 TAB'), baseKey('FAUXGLIM 3 TAB 1X10T'));
  assert.equal(baseKey('NOTREALCEF 4.5G INJ'), baseKey('NOTREALCEF 4.5G INJ 1VAI <Net>'));
  assert.notEqual(baseKey('DEMOLIV 150MG TAB'), baseKey('DEMOLIV 300MG TAB 10T'));
  assert.equal(baseKey('SAMPLOQ 5G CAP 10C'), 'SAMPLOQ 5G CAP', 'a size in the middle of the name stays');
  assert.equal(firstField('RAVI MOCKDOC SP01             SELF'), 'RAVI MOCKDOC SP01');
  assert.equal(firstField('GUNJAN SHUKLA'), 'GUNJAN SHUKLA');
});

// The December 2026 layout: no type column, but city, area, scheme, discount and net rate (made-up rows).
const addressedExport = [
  ['SOME DRUG AGENCY A-0'], ['HOSPITAL ROAD'], ['COMPANY WISE BILLNO  WISE SALE DEATILS'], ['From : 01-Dec-26  Upto : 30-Dec-26'],
  ['COMPCODE', 'VNO', 'VDT', 'ACNO', 'CUST_NAME', 'CITY', 'AREA', 'ITEMC', 'ITEM_NAME', 'QTY', 'FQTY', 'SCH', 'BATCH', 'EXPIRY', 'MRP', 'PTR', 'DIS', 'PER UNIT RATE', 'TAXABLE'],
  [128, 122, 46377, 8740, 'ANY MEDICAL', 'DEMO TOWN', 'B04', 2297, 'TESTOHEP TAB', 10, 0, '5+1', 'B1', '05/27', 205, 156.21, 7, -121.07, -1210.67],
  [128, 17439, 46357, 8137, 'CITY MEDICAL', 'DEMO TOWN', 'EAST,WEST', 2171, 'TESTOCEF 300MG TAB', 20, 0, '9+1', 'B2', '07/28', 375, 285.72, 5, 244.29, 4885.85],
  [128, 17440, 46357, 8138, 'TOWN MEDICAL', '', '', 2171, 'TESTOCEF 300MG TAB', 10, 0, '', 'B2', '07/28', 375, 285.72, 0, 285.72, 2857.2],
  [128, 17440, 46357, 8138, 'TOWN MEDICAL', '', '', 2297, 'TESTOHEP TAB', 1, 0, '', 'B1', '05/27', 205, 100, 0, 100, 100],
  [...Array(18).fill(null), 6632.38], [], ['Print Date & Time : 31-Dec-26  06:52:37'],
];
test('reads the newer export: city, area, scheme, discount, net rate, an unlabelled return and the total to check against', () => {
  const head = findHeaderRow('bills', addressedExport);
  const map = autoMap('bills', addressedExport[head]);
  assert.equal(Object.keys(map).length, addressedExport[head].length, 'every column is recognised');
  const { records, problems, total, read } = readRows('bills', addressedExport, map, head);
  assert.deepEqual([problems, records.length, total, read], [[], 4, 6632.38, 6632.38]);
  const [back, sale, bare, second] = records;
  assert.deepEqual([back.bill_no, back.qty, back.amount, back.net_rate], ['SR-122', -10, -1210.67, 121.07], 'a minus amount is a return, kept apart from a sale with the same number');
  assert.deepEqual([sale.city, sale.area, sale.scheme, sale.discount_pct, sale.net_rate, sale.amount], ['DEMO TOWN', 'EAST,WEST', '9+1', 5, 244.29, 4885.85]);
  assert.deepEqual([bare.city, bare.area, bare.scheme], [null, null, null], 'a blank address is not borrowed from the bill above');
  assert.deepEqual([second.city, second.area], [null, null], 'nor by the second medicine on that bill');
});
test('a scheme lowers the price only when no free units are listed', async () => {
  const { lineAmount, schemeShare } = await import('../shared/text.js');
  assert.equal(lineAmount({ qty: 20, rate: 285.72, discount_pct: 5, scheme: '9+1' }), 4885.81);
  assert.equal(schemeShare('9+1', 2), 1);
  for (const s of ['', null, 'NET', '0+1']) assert.equal(schemeShare(s, 0), 1);
});
