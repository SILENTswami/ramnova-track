// Makes a made-up sales register in the billing software's layout, for importing into the demo.
import writeExcelFile from 'write-excel-file/node';
const serial = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5) + 25569;
const HEAD = ['COMPCODE', 'TRNTYPE', 'VTYPE', 'VNO', 'VDT', 'ACNO', 'CUST_NAME', 'ITEMC', 'ITEM_NAME', 'QTY', 'FQTY', 'SCH', 'BATCH', 'EXPIRY', 'MRP', 'PTR', 'TAXABLE'];
const L = [ // type, bill, date, shop code, shop, item code, item, qty, free, mrp, rate
  ['SB', 90001, '2026-12-22', 501, 'DEMO MEDICAL HALL', 71, 'DEMOLIV 300MG TAB', 20, 2, 360, 274],
  ['SB', 90001, '2026-12-22', 501, 'DEMO MEDICAL HALL', 74, 'MOCKHEP TAB', 10, 0, 230, 175],
  ['SB', 90002, '2026-12-22', 505, 'WELLNESS MEDICALS (DEMO)', 73, 'SAMPLOQ10 TAB', 30, 3, 310, 236],
  ['SB', 90003, '2026-12-22', 508, 'MORNING STAR MEDICAL (DEMO)', 72, 'TRIALSIL MAX TAB', 20, 2, 350, 266],
  ['SB', 90004, '2026-12-23', 509, 'BIG BAZAAR MEDICAL AGENCY (DEMO)', 72, 'TRIALSIL MAX TAB', 40, 4, 350, 266],
  ['SB', 90005, '2026-12-23', 510, 'ROADSIDE MEDICOSE (DEMO)', 71, 'DEMOLIV 300MG TAB', 10, 0, 360, 274],
  ['SB', 90006, '2026-12-23', 520, 'BRAND NEW MEDICOS (DEMO)', 73, 'SAMPLOQ10 TAB', 10, 0, 310, 236],
  ['SR', 90007, '2026-12-23', 501, 'DEMO MEDICAL HALL', 71, 'DEMOLIV 300MG TAB', 5, 0, 360, 274],
];
const body = L.map(([t, no, d, ac, shop, ic, item, q, f, mrp, rate]) => [999, t, t, no, serial(d), ac, shop, ic, item, q, f, null, `D${2600 + ic}`, '06/28', mrp, rate, q * rate]);
const rows = [['DEMO DRUG AGENCY'], ['COMPANY WISE BILLNO WISE SALE DETAILS'], ['From : 22-Dec-26  Upto : 23-Dec-26'], HEAD, ...body, [...Array(16).fill(null), body.reduce((t, r) => t + (r[1] === 'SR' ? -r[16] : r[16]), 0)]];
await writeExcelFile(rows.map((r) => r.map((v) => (v == null ? null : { value: v })))).toFile(process.argv[2]);
