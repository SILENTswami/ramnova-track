import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideLine, splitLine } from '../shared/match.js';
import { lineAmount, nameKey } from '../shared/text.js';

const link = (doctor_id, start_date = null, end_date = null) => ({ doctor_id, start_date, end_date });
const on = (over) => decideLine({ date: '2026-12-10', medicineLinks: [], shopLinks: [], ...over });

test('credits the only doctor with both the medicine and the shop', () => {
  const d = on({ medicineLinks: [link('a'), link('b')], shopLinks: [link('a'), link('c')] });
  assert.deepEqual([d.status, d.doctorId, d.source], ['matched', 'a', 'auto']);
});
test('never guesses between two doctors, but follows a saved rule', () => {
  const both = { medicineLinks: [link('a'), link('b')], shopLinks: [link('a'), link('b')] };
  assert.equal(on(both).status, 'review');
  assert.deepEqual([on({ ...both, ruleDoctorId: 'b' }).doctorId, on({ ...both, ruleDoctorId: 'b' }).source], ['b', 'rule']);
  assert.equal(on({ ...both, ruleDoctorId: 'z' }).status, 'review', 'a rule for a doctor who no longer fits is ignored');
});
test('says why nobody fits', () => {
  assert.equal(on({ shopLinks: [link('a')] }).reason, 'medicine_not_assigned');
  assert.equal(on({ medicineLinks: [link('a')] }).reason, 'shop_not_linked');
  assert.equal(on({ medicineLinks: [link('a')], shopLinks: [link('b')] }).reason, 'no_doctor_in_common');
});
test('start counts from that day, stop counts up to the day before', () => {
  const at = (date, l) => decideLine({ date, medicineLinks: [l], shopLinks: [link('a')] }).status;
  const l = link('a', '2026-12-05', '2026-12-10');
  assert.deepEqual(['2026-12-04', '2026-12-05', '2026-12-09', '2026-12-10'].map((d) => at(d, l)), ['none', 'matched', 'matched', 'none']);
});
test('a split always adds up to the line exactly', () => {
  const parts = splitLine({ qty: 3, amount: 100 }, [{ doctor_id: 'a', qty: 1 }, { doctor_id: 'b', qty: 1 }, { doctor_id: 'c', qty: 1 }]);
  assert.deepEqual(parts.map((p) => p.amount), [33.33, 33.33, 33.34]);
  assert.throws(() => splitLine({ qty: 10, amount: 1 }, [{ doctor_id: 'a', qty: 4 }, { doctor_id: 'b', qty: 5 }]), /add up to 9/);
  assert.throws(() => splitLine({ qty: 10, amount: 1 }, [{ doctor_id: 'a', qty: 5 }, { doctor_id: 'a', qty: 5 }]), /twice/);
  assert.throws(() => splitLine({ qty: 10, amount: 1 }, [{ doctor_id: 'a', qty: 15 }, { doctor_id: 'b', qty: -5 }]), /above zero/);
  assert.deepEqual(splitLine({ qty: -10, amount: -50 }, [{ doctor_id: 'a', qty: -10 }])[0].amount, -50, 'returns work too');
});
test('names that are the same thing match, different strengths do not', () => {
  assert.equal(nameKey('R.K. MEDICAL HALL'), nameKey('r k  Medical Hall'));
  assert.equal(nameKey('TRIALSIL MAX TAB 10T <Net>'), nameKey('Trialsil Max Tab 10T'));
  assert.equal(nameKey('Sharma & Sons'), nameKey('SHARMA AND SONS'));
  assert.notEqual(nameKey('X 2.5MG'), nameKey('X 25MG'));
  assert.notEqual(nameKey('DEMOLIV 150MG'), nameKey('DEMOLIV 300MG'));
});
test('line amount takes discount, then adds GST', () => assert.equal(lineAmount({ qty: 30, rate: 276.61, discount_pct: 7, gst_pct: 5 }), 8103.29));
