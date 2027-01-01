// Makes a made-up sales register in the billing software's layout, for importing into the demo.
import writeExcelFile from 'write-excel-file/node';
import { schemeShare } from '../shared/text.js';
const serial = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5) + 25569;
const HEAD = ['COMPCODE', 'VNO', 'VDT', 'ACNO', 'CUST_NAME', 'CITY', 'AREA', 'ITEMC', 'ITEM_NAME', 'QTY', 'FQTY', 'SCH', 'BATCH', 'EXPIRY', 'MRP', 'PTR', 'DIS', 'PER UNIT RATE', 'TAXABLE'];
const PLACE = { 501: ['DEMO TOWN', 'STATION ROAD'], 506: ['SAMPLE CITY', 'LAKE VIEW'], 509: ['SAMPLE CITY', 'NORTH COLONY'], 510: ['DEMO TOWN', 'STATION ROAD'], 511: ['DEMO TOWN', 'RING ROAD'], 520: ['SAMPLE CITY', 'NEW MARKET'] };
const L = [ // sale or return, bill, date, shop code, shop, item code, item, qty, scheme, mrp, rate
  ['SB', 90001, '2026-12-22', 501, 'DEMO MEDICAL HALL', 71, 'DEMOLIV 300MG TAB', 20, '9+1', 360, 274],
  ['SB', 90001, '2026-12-22', 501, 'DEMO MEDICAL HALL', 74, 'MOCKHEP TAB', 10, '', 230, 175],
  ['SB', 90002, '2026-12-22', 506, 'WELLNESS MEDICALS (DEMO)', 73, 'SAMPLOQ10 TAB', 30, '5+1', 310, 236],
  ['SB', 90003, '2026-12-22', 509, 'MORNING STAR MEDICAL (DEMO)', 72, 'TRIALSIL MAX TAB', 20, '9+1', 350, 266],
  ['SB', 90004, '2026-12-23', 510, 'BIG BAZAAR MEDICAL AGENCY (DEMO)', 72, 'TRIALSIL MAX TAB', 40, '5+1', 350, 266],
  ['SB', 90005, '2026-12-23', 511, 'ROADSIDE MEDICOSE (DEMO)', 71, 'DEMOLIV 300MG TAB', 10, '', 360, 274],
  ['SB', 90006, '2026-12-23', 520, 'BRAND NEW MEDICOS (DEMO)', 73, 'SAMPLOQ10 TAB', 10, '', 310, 236],
  ['SR', 90007, '2026-12-23', 501, 'DEMO MEDICAL HALL', 71, 'DEMOLIV 300MG TAB', 5, '', 360, 274],
];
const body = L.map(([t, no, d, ac, shop, ic, item, q, sch, mrp, rate]) => {
  const dis = sch ? 5 : 0, sign = t === 'SR' ? -1 : 1; // a return shows only as a minus amount
  const net = Math.round(rate * schemeShare(sch) * (1 - dis / 100) * 100) / 100;
  return [999, no, serial(d), ac, shop, ...PLACE[ac], ic, item, q, 0, sch, `D${2600 + ic}`, '06/28', mrp, rate, dis, sign * net, Math.round(sign * net * q * 100) / 100];
});
const rows = [['DEMO DRUG AGENCY'], ['COMPANY WISE BILLNO WISE SALE DETAILS'], ['From : 22-Dec-26  Upto : 23-Dec-26'], HEAD, ...body, [...Array(18).fill(null), body.reduce((t, r) => t + r[18], 0)]];
await writeExcelFile(rows.map((r) => r.map((v) => (v == null ? null : { value: v })))).toFile(process.argv[2]);
