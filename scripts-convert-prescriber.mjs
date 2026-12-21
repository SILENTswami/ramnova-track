// One-time conversion of the "PRESCRIBER UPDATION" workbook into RxTrail's import formats.
// Usage: node scripts-convert-prescriber.mjs <workbook.xlsm> <output folder>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { readWorkbook } from './shared/workbook.js';
import { KINDS, parseDate } from './shared/sheets.js';
import { cleanName, firstField, nameKey } from './shared/text.js';
import { workbook } from './server/excel.js';
import { writeFileSync } from 'node:fs';

const [, , file, out] = process.argv;
const book = Object.fromEntries(readWorkbook(XLSX, new Uint8Array(readFileSync(file)), file).sheets.map((s) => [s.name, s.rows]));
const text = (v) => (v == null ? '' : String(v).trim());
const doctorName = (raw) => cleanName(firstField(raw));
const group = (raw) => text(raw).split(/\s{3,}/).slice(1).join(' ').trim();

// Doctors: name, prescriber code, rep, and the group written after the name (kept as a note).
const doctors = new Map();
const doctor = (raw) => {
  const name = doctorName(raw); if (!nameKey(name)) return null;
  if (!doctors.has(nameKey(name))) doctors.set(nameKey(name), { name, code: '', rep: '', notes: group(raw) ? `Group: ${group(raw)}` : '' });
  return doctors.get(nameKey(name));
};
const links = new Map(); // "doctor|medicine|shop" rows for the Assignments sheet
const link = (d, medicine = '', shop = '') => { if (d) links.set(`${nameKey(d.name)}|${nameKey(medicine)}|${nameKey(shop)}`, { doctor: d.name, medicine: cleanName(medicine), shop: cleanName(shop) }); };

for (const r of book.FS.slice(1)) {               // MRCODE, MR, P.CODE, PRESCRIBER, then shops
  const d = doctor(r[3]); if (!d) continue;
  d.code ||= text(r[2]); d.rep ||= cleanName(r[1] ?? '');
  r.slice(4).filter((v) => nameKey(v)).forEach((shop) => link(d, '', shop));
}
for (const r of book.P2.slice(1)) {               // PRESCRIBER, (a separate list), count, then medicines
  const d = doctor(r[0]); if (!d) continue;
  r.slice(4).filter((v) => nameKey(v)).forEach((m) => link(d, m));
}
for (const r of book.P3.slice(1)) {               // ITEM, PRESCRIBER, then shops for that item
  const d = doctor(r[1]); if (!d || !nameKey(r[0])) continue;
  link(d, r[0]);
  r.slice(2).filter((v) => nameKey(v)).forEach((shop) => link(d, '', shop));
}
// November sales with the prescriber filled in by hand (sheet PU). Headings sit over columns E onwards.
const pu = book.PU, head = pu[0].map(text);
const at = (name) => head.indexOf(name);
const bills = pu.slice(1).filter((r) => text(r[at('ITEM_NAME')]) && text(r[3])).map((r) => {
  const d = doctor(r[3]);
  return { bill_no: text(r[at('VNO')]), bill_date: parseDate(r[at('VDT')]), shop: cleanName(r[at('CUST_NAME')]), medicine: cleanName(r[at('ITEM_NAME')]), batch: text(r[at('BATCH')]),
    qty: Number(r[at('QTY')]), free: Number(r[at('FQTY')]) || 0, mrp: Number(r[at('MRP')]) || null, rate: Number(r[at('PTR')]) || null, amount: Math.round(Number(r[at('TAXABLE')]) * 100) / 100, doctor: d.name };
});

const sheet = (kind, rows) => ({ name: KINDS[kind].label, columns: KINDS[kind].fields.map((f) => ({ key: f.key, label: f.label, type: f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text' })), rows });
writeFileSync(join(out, '1 Doctors.xlsx'), await workbook([sheet('doctors', [...doctors.values()])]));
writeFileSync(join(out, '2 Assignments.xlsx'), await workbook([sheet('assignments', [...links.values()])]));
writeFileSync(join(out, '3 November bills with prescriber.xlsx'), await workbook([sheet('bills', bills)]));
const count = (f) => [...links.values()].filter(f).length;
console.log(JSON.stringify({ doctors: doctors.size, withCode: [...doctors.values()].filter((d) => d.code).length, withRep: [...doctors.values()].filter((d) => d.rep).length,
  medicineLinks: count((l) => l.medicine), shopLinks: count((l) => l.shop), novemberLines: bills.length, novemberFrom: bills.map((b) => b.bill_date).sort()[0], novemberTo: bills.map((b) => b.bill_date).sort().at(-1) }));
