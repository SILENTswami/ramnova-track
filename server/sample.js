import { lineAmount, nameKey, round2 } from '../shared/text.js';
import { insert, now, today } from './db.js';
import { rematch } from './rematch.js';

// Demo data. Everything here is invented: medicines, prices, doctors, shops, reps and areas.
const REPS = ['Ankit (demo rep)', 'Imran (demo rep)', 'Own sales (demo)'];
const MEDICINES = [ // invented names and prices; [name, MRP, rate, how often it sells]
  ['DEMOLIV 300MG TAB 10T', 360, 274, 9], ['TRIALSIL MAX TAB 10T', 350, 266, 9], ['SAMPLOQ10 TAB 10T', 310, 236, 8], ['MOCKHEP TAB 10T', 230, 175, 6],
  ['DUMMYPRAZ LS CAP 10C', 210, 160, 3], ['PRETENDRAB DSR CAP 10C', 120, 91, 3], ['FAUXGLIM-4MG TAB 10T', 82, 62, 2], ['NOTREALCEF 1G 1VAI', 230, 70, 2],
  ['SHAMMIN-200 MG 10T', 210, 160, 2], ['TESTCAL PLUS SOFTGEL 10C', 205, 156, 2], ['FAUXGLIM-1MG 10T', 68, 52, 1], ['FAUXGLIM-3 TAB 1X10T', 64, 49, 1],
  ['SAMPLOQ PROTEIN POWDER 200G', 340, 259, 1], ['FAUXGLIM-2 MG 10T', 72, 55, 1], ['MOCKBREATH TAB 10T', 190, 145, 1], ['SHAMMIN-400 TAB 10T', 395, 301, 1],
  ['DEMOBONE D TAB 10T', 170, 129, 1], ['TRIALKAST TAB 10T', 140, 107, 1], ['DUMMYZYME SYRUP 150ML', 190, 145, 1], ['PRETENDTOP DSR CAP 10C', 118, 90, 1],
  ['MOCKNEURO NT TAB 1X15', 150, 114, 0], // assigned in the demo, but not sold yet
];
const SHORT = ['LIV', 'SIL', 'Q10', 'HEP', 'PRAZ', 'RAB', 'GLIM4', 'CEF', 'MIN2', 'CAL', 'GLIM1', 'GLIM3', 'PROT', 'GLIM2', 'BREATH', 'MIN4', 'BONE', 'KAST', 'ZYME', 'TOP', 'NEURO'];
const M = Object.fromEntries(SHORT.map((short, i) => [short, i]));
// name, speciality, area, rep
const DOCTORS = [
  ['Dr Anjali Verma (demo)', 'Physician', 'Station Road', 0], ['Dr Rohit Sinha (demo)', 'Gastroenterologist', 'Station Road', 0], ['Dr Meera Choudhary (demo)', 'Gynaecologist', 'Market Square', 1],
  ['Dr Vikas Anand (demo)', 'Orthopaedic', 'Market Square', 1], ['Dr Nusrat Parveen (demo)', 'Physician', 'Lake View', 1], ['Dr Alok Ranjan (demo)', 'Diabetologist', 'Lake View', 2],
  ['Dr Priya Thakur (demo)', 'Child specialist', 'College Road', 2], ['Dr Sameer Khan (demo)', 'Surgeon', 'College Road', 0], ['Dr Kavita Rao (demo)', 'Physician', 'North Colony', 2],
  ['Dr Deepak Arora (demo)', 'Chest physician', 'North Colony', 1],
];
const SHOPS = [
  ['Demo Medical Hall', 'Station Road', 'Demo Town'], ['Sunrise Medicos (demo)', 'Station Road', 'Demo Town'], ['Lifeline Drug House (demo)', 'Market Square', 'Demo Town'], ['Green Cross Pharmacy (demo)', 'Market Square', 'Demo Town'],
  ['Care Plus Chemist (demo)', 'Lake View', 'Sample City'], ['Wellness Medicals (demo)', 'Lake View', 'Sample City'], ['City Health Store (demo)', 'College Road', 'Demo Town'], ['Trust Pharma (demo)', 'College Road', 'Demo Town'],
  ['Morning Star Medical (demo)', 'North Colony', 'Sample City'], ['Big Bazaar Medical Agency (demo)', 'Station Road', 'Demo Town'], ['Roadside Medicose (demo)', 'Ring Road', 'Demo Town'],
];
// Doctor → medicines (by short name) and shops (by index). Shop 9 is a big shop several doctors use, so some of its bills need a decision.
const ASSIGNED = [
  [0, ['SIL', 'LIV', 'HEP', 'PRAZ'], [0, 1, 9]], [1, ['LIV', 'HEP', 'RAB', 'MIN2'], [1, 9]],
  [2, ['Q10', 'PROT', 'CAL', 'BONE'], [2, 3]], [3, ['CAL', 'BONE', 'MIN4', 'SIL'], [3, 2]],
  [4, ['SIL', 'Q10', 'BREATH', 'KAST'], [4, 5, 9]], [5, ['GLIM4', 'GLIM1', 'GLIM3', 'GLIM2', 'NEURO'], [4, 5]],
  [6, ['ZYME', 'CEF', 'KAST'], [6, 7]], [7, ['CEF', 'TOP', 'LIV'], [7, 6]],
  [8, ['SIL', 'HEP', 'Q10', 'NEURO'], [8, 9]], [9, ['BREATH', 'KAST', 'PRAZ'], [8]],
];
const TARGET = { SIL: 60, LIV: 60, Q10: 50, HEP: 40 };

export async function loadSample(db) {
  let seed = 20261;
  const rand = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const id = (kind, n) => `${kind}_smp${n}`;
  const at = now();
  const base = (kind, n, name) => ({ id: id(kind, n), name, name_key: nameKey(name), created_at: at });
  const med = (short) => M[short];
  const stmts = [
    ...REPS.map((name, i) => insert('reps', { ...base('rep', i, name), area: 'Demo town' })),
    ...DOCTORS.map(([name, speciality, area, rep], i) => insert('doctors', { ...base('doc', i, name), speciality, area, rep_id: id('rep', rep) })),
    ...SHOPS.map(([name, area, city], i) => insert('shops', { ...base('shp', i, name), area, city, code: String(501 + i) })),
    ...MEDICINES.map(([name, mrp, rate], i) => insert('medicines', { ...base('med', i, name), company: 'Demo Pharma', mrp, rate, gst_pct: 5 })),
    ...ASSIGNED.flatMap(([d, meds]) => meds.map((m) => insert('doctor_medicines', { doctor_id: id('doc', d), medicine_id: id('med', med(m)), target_qty: TARGET[m] ?? 20, start_date: m === 'NEURO' ? today() : null }))),
    ...ASSIGNED.flatMap(([d, , shops]) => shops.map((s) => insert('doctor_shops', { doctor_id: id('doc', d), shop_id: id('shp', s) }))),
  ];
  // Six months of bills: mostly the linked doctors' medicines, weighted by how well each sells, plus a few lines nobody is assigned.
  const end = new Date(`${today()}T00:00:00Z`).getTime();
  const DAYS = 170, BILLS = 160;
  const weighted = (meds) => { const w = meds.flatMap((m) => Array(Math.max(1, MEDICINES[med(m)][3])).fill(m)); return pick(w); };
  let pay = 0;
  for (let n = 0; n < BILLS; n++) {
    const date = new Date(end - Math.round(DAYS * (1 - n / (BILLS - 1))) * 864e5).toISOString().slice(0, 10);
    const s = Math.floor(rand() * SHOPS.length);
    const here = ASSIGNED.filter(([, , shops]) => shops.includes(s));
    const items = new Set();
    for (let k = 0, count = 1 + Math.floor(rand() * 3); k < count; k++) {
      items.add(here.length && rand() < 0.88 ? med(weighted(pick(here)[1].filter((m) => m !== 'NEURO'))) : Math.floor(rand() * (MEDICINES.length - 1)));
    }
    let total = 0;
    const lines = [...items].map((m, pos) => {
      const qty = pick([5, 10, 10, 20, 20, 30]);
      const [, mrp, rate] = MEDICINES[m];
      const scheme = qty >= 30 ? '5+1' : qty >= 20 ? '9+1' : null, discount_pct = qty >= 20 ? 5 : 0;
      const amount = lineAmount({ qty, rate, scheme, discount_pct }); // as on the billing export: the taxable value
      total += amount;
      return insert('bill_lines', { id: id('lin', `${n}x${pos}`), bill_id: id('bil', n), medicine_id: id('med', m), pos, batch: `D${2600 + m}`, expiry: '06/28', qty, free: 0, scheme, mrp, rate, discount_pct, net_rate: round2(amount / qty), gst_pct: 0, amount });
    });
    total = Math.round(total * 100) / 100;
    stmts.push(insert('bills', { id: id('bil', n), bill_no: String(17000 + n * 7), bill_date: date, shop_id: id('shp', s), total, created_at: at }), ...lines);
    if (n < BILLS - 25 && rand() < 0.85) stmts.push(insert('payments', { id: id('pay', pay++), pay_date: date, direction: 'in', shop_id: id('shp', s), amount: total, mode: pick(['Cash', 'UPI', 'Bank']), category: 'Bill payment', ref: String(17000 + n * 7), created_at: at }));
  }
  stmts.push({ sql: "INSERT INTO settings (key,value) VALUES ('sample','1') ON CONFLICT (key) DO UPDATE SET value='1'", args: [] });
  await db.batch(stmts);
  await rematch(db, { all: true });
}
